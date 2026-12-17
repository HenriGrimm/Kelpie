/**
 * The voice engine: a child process that owns sherpa-onnx and the speech
 * models, and does nothing but turn audio into text.
 *
 * Ported from Minnow `server/voice/engine/child.js` (27dca8151), recognition
 * only: Kokoro TTS and its GPL phonemizer are not here (docs/PLAN.md §4).
 *
 * It runs apart from kelpie-core so a native crash costs one utterance, not
 * core. Forked by engine-host.ts with an IPC channel (serialization:
 * 'advanced', so audio travels as typed arrays). CPU only: the GPU belongs to
 * the pilot model.
 *
 * Messages: see protocol.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { encodeHotwords, parseTokens } from '../hotwords.ts';
import { ListenSession, SAMPLE_RATE, int16ToFloat32 } from './listen-session.ts';
import type { DecodeResult, VadLike } from './listen-session.ts';
import type { ChildMessage, HostMessage } from './protocol.ts';

// ESM (run directly or bundled as .mjs) has import.meta.url; a CommonJS bundle has an empty import.meta and a real require.
const nodeRequire: NodeJS.Require = import.meta.url ? createRequire(import.meta.url) : require;

/* eslint-disable @typescript-eslint/no-explicit-any */
interface SherpaStream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
}
interface SherpaRecognizer {
  createStream(hotwords?: string): SherpaStream;
  decodeAsync(stream: SherpaStream): Promise<DecodeResult>;
}
interface SherpaModule {
  OfflineRecognizer: { createAsync(config: unknown): Promise<SherpaRecognizer> };
  Vad: new (config: unknown, bufferSeconds: number) => VadLike;
}

let sherpa: SherpaModule | null = null;
let threads = 2;
let dictationDir = '';
let vadPath = '';
let hotwordsScore = 1.5;
let maxActivePaths = 4;

let recognizer: Promise<SherpaRecognizer> | null = null;
let vocabulary: Map<string, number> | null = null;
/** One decode at a time: the recognizer is shared by every session. */
let decodeChain: Promise<unknown> = Promise.resolve();
/** Encoded hotword strings, by the joined raw list. */
const hotwordCache = new Map<string, string>();

interface ListenEntry {
  session: ListenSession | null;
  backlog: Float32Array[];
  closed: boolean;
  stopRequested: boolean;
  partials?: 'all' | 'head';
}
const listens = new Map<string, ListenEntry>();

function send(message: ChildMessage): void {
  try {
    process.send?.(message);
  } catch {
    // The host went away; it will not read this.
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function loadSherpa(): SherpaModule {
  sherpa ??= nodeRequire('sherpa-onnx-node') as SherpaModule;
  return sherpa;
}

// ── Recognition ─────────────────────────────────────────────────────────────

function modelFile(name: string): string {
  return path.join(dictationDir, name);
}

/**
 * The Parakeet recognizer. `modified_beam_search` (4 paths) rather than
 * Minnow's greedy search: it is what enables per-stream hotwords, costs about
 * 10 ms more per utterance, and keeps a single copy of the model resident.
 */
function getRecognizer(): Promise<SherpaRecognizer> {
  if (!recognizer) {
    const { OfflineRecognizer } = loadSherpa();
    const pending = OfflineRecognizer.createAsync({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: modelFile('encoder.int8.onnx'),
          decoder: modelFile('decoder.int8.onnx'),
          joiner: modelFile('joiner.int8.onnx'),
        },
        tokens: modelFile('tokens.txt'),
        numThreads: threads,
        provider: 'cpu',
        debug: 0,
        modelType: 'nemo_transducer',
      },
      decodingMethod: 'modified_beam_search',
      maxActivePaths,
      hotwordsScore,
    });
    recognizer = pending;
    pending.catch(() => {
      if (recognizer === pending) recognizer = null;
    });
  }
  return recognizer;
}

function getVocabulary(): Map<string, number> {
  vocabulary ??= parseTokens(fs.readFileSync(modelFile('tokens.txt'), 'utf8'));
  return vocabulary;
}

function hotwordsArg(hotwords: string[]): string {
  if (!hotwords.length) return '';
  const key = hotwords.join('\u0000');
  let encoded = hotwordCache.get(key);
  if (encoded === undefined) {
    encoded = encodeHotwords(hotwords, getVocabulary());
    if (hotwordCache.size > 32) hotwordCache.clear();
    hotwordCache.set(key, encoded);
  }
  return encoded;
}

function decoderFor(rec: SherpaRecognizer, hotwords: string) {
  return (samples: Float32Array): Promise<DecodeResult> => {
    const next = decodeChain
      .catch(() => undefined)
      .then(async () => {
        const stream = hotwords ? rec.createStream(hotwords) : rec.createStream();
        stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
        return rec.decodeAsync(stream);
      });
    decodeChain = next;
    return next;
  };
}

function createVad(): VadLike {
  const { Vad } = loadSherpa();
  return new Vad(
    {
      sileroVad: {
        model: vadPath,
        threshold: 0.45,
        minSilenceDuration: 0.45,
        minSpeechDuration: 0.2,
        maxSpeechDuration: 20,
        windowSize: 512,
      },
      sampleRate: SAMPLE_RATE,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    60,
  );
}

async function openListen(msg: Extract<HostMessage, { op: 'listen.open' }>): Promise<void> {
  const entry: ListenEntry = { session: null, backlog: [], closed: false, stopRequested: false };
  listens.set(msg.sid, entry);
  try {
    const rec = await getRecognizer();
    const decode = decoderFor(rec, hotwordsArg(msg.hotwords ?? []));
    if (entry.closed) return;
    const session: ListenSession = new ListenSession({
      vad: createVad(),
      decode,
      partialEveryMs: msg.partialEveryMs,
      emit: (event) => {
        if (entry.closed) return;
        switch (event.type) {
          case 'speech':
            send({ ev: 'listen.speech', sid: msg.sid, utterance: event.utterance, t0: event.t0 });
            return;
          case 'partial':
            send({ ev: 'listen.partial', sid: msg.sid, utterance: event.utterance, text: event.text });
            return;
          case 'final':
            send({ ev: 'listen.final', sid: msg.sid, utterance: event.utterance, text: event.text, t0: event.t0, t1: event.t1 });
            return;
          case 'done':
            listens.delete(msg.sid);
            send({ ev: 'listen.done', sid: msg.sid, heardSpeech: session.heardSpeech, finals: session.finals });
            return;
          case 'error':
            send({ ev: 'listen.error', sid: msg.sid, message: event.message });
            return;
          default:
        }
      },
    });
    entry.session = session;
    if (entry.partials) session.setPartialMode(entry.partials);
    send({ ev: 'listen.ready', sid: msg.sid });
    for (const samples of entry.backlog.splice(0)) session.accept(samples);
    if (entry.stopRequested) void session.stop();
  } catch (error) {
    listens.delete(msg.sid);
    send({ ev: 'listen.error', sid: msg.sid, message: messageOf(error), fatal: true });
  }
}

function listenAudio(msg: Extract<HostMessage, { op: 'listen.audio' }>): void {
  const entry = listens.get(msg.sid);
  if (!entry || entry.closed || entry.stopRequested) return;
  const samples = int16ToFloat32(msg.pcm);
  if (entry.session) entry.session.accept(samples);
  else entry.backlog.push(samples);
}

function listenMode(msg: Extract<HostMessage, { op: 'listen.mode' }>): void {
  const entry = listens.get(msg.sid);
  if (!entry) return;
  entry.partials = msg.partials;
  entry.session?.setPartialMode(msg.partials);
}

function stopListen(msg: Extract<HostMessage, { op: 'listen.stop' }>): void {
  const entry = listens.get(msg.sid);
  if (!entry) {
    send({ ev: 'listen.done', sid: msg.sid, heardSpeech: false, finals: 0 });
    return;
  }
  if (entry.session) void entry.session.stop();
  else entry.stopRequested = true;
}

function cancelListen(msg: Extract<HostMessage, { op: 'listen.cancel' }>): void {
  const entry = listens.get(msg.sid);
  if (!entry) return;
  entry.closed = true;
  entry.session?.cancel();
  listens.delete(msg.sid);
}

async function decodeOnce(msg: Extract<HostMessage, { op: 'decode' }>): Promise<void> {
  const started = performance.now();
  try {
    const rec = await getRecognizer();
    const result = await decoderFor(rec, hotwordsArg(msg.hotwords ?? []))(int16ToFloat32(msg.pcm));
    send({ ev: 'decoded', id: msg.id, text: String(result?.text ?? '').trim(), ms: Math.round(performance.now() - started) });
  } catch (error) {
    send({ ev: 'decoded', id: msg.id, error: messageOf(error) });
  }
}

async function warm(msg: Extract<HostMessage, { op: 'warm' }>): Promise<void> {
  const started = performance.now();
  try {
    if (!fs.existsSync(vadPath)) throw new Error(`Voice activity model not found: ${vadPath}`);
    createVad();
    getVocabulary();
    await getRecognizer();
    send({ ev: 'warmed', id: msg.id, loadMs: Math.round(performance.now() - started) });
  } catch (error) {
    send({ ev: 'warmed', id: msg.id, error: messageOf(error) });
  }
}

// ── Messages ────────────────────────────────────────────────────────────────

async function handle(msg: HostMessage): Promise<void> {
  switch (msg?.op) {
    case 'init':
      threads = Math.max(1, Math.min(8, Number(msg.threads) || 2));
      dictationDir = String(msg.dictationDir ?? '');
      vadPath = String(msg.vadPath ?? '');
      hotwordsScore = Number.isFinite(msg.hotwordsScore) ? msg.hotwordsScore : 1.5;
      maxActivePaths = Math.max(1, Math.min(16, Number(msg.maxActivePaths) || 4));
      try {
        loadSherpa();
      } catch (error) {
        // Without sherpa-onnx there is no engine: exit so the host fails fast.
        console.error(`error: cannot load sherpa-onnx-node: ${messageOf(error).split('\n')[0]}`);
        send({ ev: 'fatal', message: messageOf(error) });
        process.exit(78);
      }
      send({ ev: 'ready', pid: process.pid });
      return;
    case 'warm':
      return warm(msg);
    case 'listen.open':
      return openListen(msg);
    case 'listen.audio':
      return listenAudio(msg);
    case 'listen.mode':
      return listenMode(msg);
    case 'listen.stop':
      return stopListen(msg);
    case 'listen.cancel':
      return cancelListen(msg);
    case 'decode':
      return decodeOnce(msg);
    case 'unload':
      process.exit(0);
      return;
    default:
  }
}

process.on('message', (msg: HostMessage) => {
  handle(msg).catch((error: unknown) => send({ ev: 'fatal', message: messageOf(error) }));
});
process.on('disconnect', () => process.exit(0));
process.on('uncaughtException', (error) => {
  send({ ev: 'fatal', message: messageOf(error) });
  process.exit(70);
});
