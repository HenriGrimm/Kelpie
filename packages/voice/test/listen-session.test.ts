/**
 * The engine's listen session, driven by a fake voice detector and decoder:
 * partials while someone talks, one final per utterance with word times, in
 * order, and `done` only after the last one.
 *
 * Ported from Minnow test/voice/listen-session.test.mjs (27dca8151), plus
 * Kelpie's checks of the partial cadence and the heardSpeech/finals counters.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ListenSession, SAMPLE_RATE, VAD_WINDOW, int16ToFloat32, wordsFromResult } from '../src/engine/listen-session.ts';
import type { DecodeResult, ListenSessionOptions, SessionEvent, SpeechSegment, VadLike } from '../src/engine/listen-session.ts';

/** Speech is any window louder than 0.1; three quiet windows end it. */
class FakeVad implements VadLike {
  fed = 0;
  speechStart = -1;
  speech: Float32Array[] = [];
  quiet = 0;
  segments: SpeechSegment[] = [];
  acceptWaveform(window: Float32Array): void {
    const loud = window.some((v) => Math.abs(v) > 0.1);
    if (loud) {
      if (this.speechStart < 0) this.speechStart = this.fed;
      this.quiet = 0;
    } else if (this.speechStart >= 0) {
      this.quiet += 1;
    }
    if (this.speechStart >= 0) this.speech.push(window.slice());
    this.fed += window.length;
    if (this.speechStart >= 0 && this.quiet >= 3) this.close();
  }
  close(): void {
    const length = this.speech.reduce((n, w) => n + w.length, 0);
    const samples = new Float32Array(length);
    let at = 0;
    for (const w of this.speech) {
      samples.set(w, at);
      at += w.length;
    }
    this.segments.push({ start: this.speechStart, samples });
    this.speechStart = -1;
    this.speech = [];
    this.quiet = 0;
  }
  isDetected(): boolean {
    return this.speechStart >= 0;
  }
  isEmpty(): boolean {
    return this.segments.length === 0;
  }
  front(): SpeechSegment {
    return this.segments[0];
  }
  pop(): void {
    this.segments.shift();
  }
  flush(): void {
    if (this.speechStart >= 0) this.close();
  }
}

const loud = (ms: number) => new Float32Array(Math.round((ms / 1000) * SAMPLE_RATE)).fill(0.5);
const quiet = (ms: number) => new Float32Array(Math.round((ms / 1000) * SAMPLE_RATE));

/** Says one word per 200 ms of audio heard. */
async function decode(samples: Float32Array): Promise<DecodeResult> {
  const count = Math.max(1, Math.round(samples.length / (SAMPLE_RATE * 0.2)));
  const words = Array.from({ length: count }, (_, i) => `w${i}`);
  return {
    text: words.join(' '),
    tokens: words.flatMap((w) => [` ${w.slice(0, 1)}`, w.slice(1)]),
    timestamps: words.flatMap((_, i) => [i * 0.2, i * 0.2 + 0.1]),
  };
}

function session(options: Partial<ListenSessionOptions> = {}) {
  const events: SessionEvent[] = [];
  const listen = new ListenSession({ vad: new FakeVad(), decode, emit: (e) => events.push(e), words: true, partialEveryMs: 300, ...options });
  return { listen, events };
}

/** Audio arrives in 20 ms frames, as it does from the microphone. */
async function play(listen: ListenSession, samples: Float32Array) {
  const frame = SAMPLE_RATE / 50;
  for (let at = 0; at < samples.length; at += frame) {
    listen.accept(samples.subarray(at, at + frame));
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('word times come from token starts, offset into the session', () => {
  const words = wordsFromResult({ tokens: [' hel', 'lo', ' wor', 'ld', '.'], timestamps: [0, 0.2, 0.5, 0.7, 0.9] }, 1000);
  assert.deepEqual(words, [
    { t: 1000, w: 'hello' },
    { t: 1500, w: 'world.' },
  ]);
});

test('int16 PCM converts to floats in [-1, 1)', () => {
  assert.deepEqual([...int16ToFloat32(new Int16Array([0, 16384, -32768]))], [0, 0.5, -1]);
});

test('one utterance: partials while talking, then a final with word times, then done', async () => {
  const { listen, events } = session();
  await play(listen, quiet(300));
  await play(listen, loud(1000));
  await play(listen, quiet(300));
  await listen.stop();
  const types = events.map((e) => e.type);
  assert.ok(types.includes('partial'), 'words appear before the pause');
  assert.deepEqual(types.slice(-2), ['final', 'done']);
  const final = events.find((e) => e.type === 'final');
  assert.ok(final && final.type === 'final');
  assert.equal(final.utterance, 0);
  assert.ok(Math.abs(final.t0 - 300) <= (VAD_WINDOW / SAMPLE_RATE) * 1000, `t0 ${final.t0}`);
  assert.ok(final.t1 > final.t0 + 900);
  assert.equal(final.words?.[0].t, final.t0, 'the first word starts where the utterance does');
  for (const partial of events.filter((e) => e.type === 'partial')) assert.equal(partial.utterance, 0);
  assert.equal(listen.heardSpeech, true);
  assert.equal(listen.finals, 1);
});

test('partials follow the cadence: about one per partialEveryMs of speech', async () => {
  const { listen, events } = session({ partialEveryMs: 400 });
  await play(listen, loud(2000));
  await listen.stop();
  const partials = events.filter((e) => e.type === 'partial').length;
  // 2 s of speech at 400 ms: up to 5 partials, fewer when consecutive texts repeat.
  assert.ok(partials >= 3 && partials <= 5, `partials ${partials}`);
});

test('a partial is not sent twice with the same text', async () => {
  const same = async () => ({ text: 'same' });
  const { listen, events } = session({ decode: same, partialEveryMs: 100 });
  await play(listen, loud(1200));
  await listen.stop();
  assert.equal(events.filter((e) => e.type === 'partial').length, 1);
});

test('two utterances come back in order with their own ids', async () => {
  const { listen, events } = session();
  listen.accept(loud(600));
  listen.accept(quiet(400));
  listen.accept(loud(600));
  await listen.stop();
  const finals = events.filter((e) => e.type === 'final');
  assert.deepEqual(
    finals.map((e) => e.utterance),
    [0, 1],
  );
  assert.ok(finals[1].type === 'final' && finals[0].type === 'final' && finals[1].t0 >= finals[0].t1);
  assert.equal(events.at(-1)?.type, 'done');
  assert.equal(listen.finals, 2);
});

test('silence alone gives only done, and heardSpeech stays false', async () => {
  const { listen, events } = session();
  listen.accept(quiet(2000));
  await listen.stop();
  assert.deepEqual(
    events.map((e) => e.type),
    ['done'],
  );
  assert.equal(listen.heardSpeech, false);
});

test('stop flushes an utterance still open', async () => {
  const { listen, events } = session();
  listen.accept(loud(700));
  await listen.stop();
  assert.deepEqual(
    events.filter((e) => e.type !== 'partial').map((e) => e.type),
    ['speech', 'final', 'done'],
  );
});

test('with no decoder the session hands back speech segments', async () => {
  const { listen, events } = session({ decode: null });
  listen.accept(loud(500));
  await listen.stop();
  const segment = events.find((e) => e.type === 'segment');
  assert.ok(segment && segment.type === 'segment');
  assert.ok(segment.samples.length >= SAMPLE_RATE * 0.5);
  assert.equal(events.at(-1)?.type, 'done');
});

test('a decoder error is reported and the session still ends', async () => {
  const failing = async (): Promise<DecodeResult> => {
    throw new Error('decoder broke');
  };
  const { listen, events } = session({ decode: failing });
  listen.accept(loud(500));
  await listen.stop();
  assert.ok(events.some((e) => e.type === 'error' && e.message === 'decoder broke'));
  assert.equal(events.at(-1)?.type, 'done');
});

test('cancel drops everything still to come', async () => {
  const { listen, events } = session();
  listen.accept(loud(800));
  listen.cancel();
  listen.accept(quiet(400));
  await listen.stop();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    events.some((e) => e.type === 'final' || e.type === 'done'),
    false,
  );
});

test('odd-sized chunks are windowed without losing samples', async () => {
  const vad = new FakeVad();
  const listen = new ListenSession({ vad, decode, emit: () => {} });
  for (const n of [1, 511, 513, 100, 1000, 7]) listen.accept(new Float32Array(n));
  assert.equal(vad.fed + listen.pending.length, 1 + 511 + 513 + 100 + 1000 + 7);
  await listen.stop();
});

test('head mode stops partials early in an utterance; all mode resumes them', async () => {
  const { listen, events } = session();
  listen.setPartialMode('head');
  listen.accept(loud(4000));
  await new Promise((r) => setTimeout(r, 20));
  const headPartials = events.filter((e) => e.type === 'partial').length;
  assert.ok(headPartials >= 1 && headPartials <= 4, `head partials: ${headPartials}`);
  listen.setPartialMode('all');
  listen.accept(loud(1200));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(events.filter((e) => e.type === 'partial').length > headPartials);
  await listen.stop();
  assert.equal(events.filter((e) => e.type === 'speech').length, 1);
});
