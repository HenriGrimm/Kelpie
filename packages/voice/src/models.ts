/**
 * Finding and installing the speech models.
 *
 * - The dictation model is Parakeet TDT 0.6B v2 (`dictation-en-0.6b`),
 *   downloaded on first use. Parakeet TDT 110M (`dictation-en`) is the
 *   fallback: a Kelpie install of it, or Minnow's, reused in place.
 * - The voice activity model (Silero VAD) ships with the app.
 *
 * Catalog entry and install steps ported from Minnow `server/voice/catalog.js`
 * and `server/voice/models.js` (27dca8151); extraction uses the system
 * `tar` (`/usr/bin/tar` on macOS, `%SystemRoot%\System32\tar.exe` on Windows;
 * both are bsdtar with bzip2) instead of npm `tar` + `unbzip2-stream`, so this package has
 * no extra dependencies.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { VoiceModelPaths } from './api.ts';

export interface ModelFile {
  name: string;
  bytes: number;
}

export interface ArchiveSpec {
  urls: string[];
  sha256: string;
  bytes: number;
  /** Top folder inside the archive. */
  root: string;
  files: ModelFile[];
}

export interface DictationModel {
  id: string;
  label: string;
  detail: string;
  license: string;
  attribution: string;
  archive: ArchiveSpec;
}

const SHERPA_RELEASES = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';

/**
 * English dictation, small: Parakeet TDT 110M, pinned exactly as in Minnow's
 * catalog. Kept as the fallback (and reused from a Minnow install).
 */
export const DICTATION_EN_110M: DictationModel = Object.freeze({
  id: 'dictation-en',
  label: 'English dictation (small)',
  detail: 'Parakeet TDT 110M',
  license: 'CC-BY-4.0',
  attribution: 'NVIDIA Parakeet TDT 110M (CC-BY-4.0), ONNX export by k2-fsa sherpa-onnx',
  archive: Object.freeze({
    urls: [`${SHERPA_RELEASES}/asr-models/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2`],
    sha256: 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b',
    bytes: 108_035_095,
    root: 'sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8',
    files: [
      { name: 'encoder.int8.onnx', bytes: 131_113_202 },
      { name: 'decoder.int8.onnx', bytes: 3_955_863 },
      { name: 'joiner.int8.onnx', bytes: 1_411_403 },
      { name: 'tokens.txt', bytes: 9_953 },
    ],
  }),
});

/**
 * English dictation, default: Parakeet TDT 0.6B v2 (int8). Same file layout
 * and recognizer config as the 110M (`nemo_transducer`, per-stream hotwords);
 * the feature size (128 mel bins) is read from the model's metadata.
 * Benchmark and per-tier decision: eval/stt/bench.ts, docs/PLAN.md.
 */
export const DICTATION_EN_06B: DictationModel = Object.freeze({
  id: 'dictation-en-0.6b',
  label: 'English dictation',
  detail: 'Parakeet TDT 0.6B v2',
  license: 'CC-BY-4.0',
  attribution: 'NVIDIA Parakeet TDT 0.6B v2 (CC-BY-4.0), ONNX export by k2-fsa sherpa-onnx',
  archive: Object.freeze({
    urls: [`${SHERPA_RELEASES}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2`],
    sha256: '6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714',
    bytes: 482_440_461,
    root: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8',
    files: [
      { name: 'encoder.int8.onnx', bytes: 652_282_309 },
      { name: 'decoder.int8.onnx', bytes: 7_257_753 },
      { name: 'joiner.int8.onnx', bytes: 1_739_080 },
      { name: 'tokens.txt', bytes: 9_384 },
    ],
  }),
});

/** The English dictation model an install downloads. */
export const DICTATION_EN: DictationModel = DICTATION_EN_06B;

/** Every English dictation model resolve accepts, most preferred first. */
export const DICTATION_MODELS: readonly DictationModel[] = Object.freeze([DICTATION_EN_06B, DICTATION_EN_110M]);

/**
 * Speaker voiceprints: NVIDIA TitaNet small (Apache-2.0, the NeMo toolkit's license), ONNX export by
 * sherpa-onnx. 40 MB on disk, ~25 ms per utterance on one CPU core. Lets
 * Kelpie tell the user's voice from other people's in a conversation.
 */
export const SPEAKER_MODEL = Object.freeze({
  id: 'speaker-en',
  label: 'Voice match',
  license: 'Apache-2.0',
  attribution: 'NVIDIA TitaNet small (Apache-2.0), ONNX export by k2-fsa sherpa-onnx',
  file: 'nemo_en_titanet_small.onnx',
  urls: [`${SHERPA_RELEASES}/speaker-recongition-models/nemo_en_titanet_small.onnx`],
  sha256: 'ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e',
  bytes: 40_257_283,
});

/** `<dataDir>/models/speech/speaker-en/nemo_en_titanet_small.onnx`. */
export function speakerModelPath(dataDir: string): string {
  return path.join(dataDir, 'models', 'speech', SPEAKER_MODEL.id, SPEAKER_MODEL.file);
}

/** The speaker model's path when it is installed (right size), else null. */
export function resolveSpeakerModel(dataDir: string): string | null {
  const file = speakerModelPath(dataDir);
  try {
    return fs.statSync(file).size === SPEAKER_MODEL.bytes ? file : null;
  } catch {
    return null;
  }
}

/** Download the speaker model (a model download); resumes, checks its SHA-256. Resolves with its path. */
export async function installSpeakerModel(options: { dataDir: string; signal?: AbortSignal }): Promise<string> {
  const dest = speakerModelPath(options.dataDir);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await downloadFile({
    urls: [...SPEAKER_MODEL.urls],
    dest,
    bytes: SPEAKER_MODEL.bytes,
    sha256: SPEAKER_MODEL.sha256,
    signal: options.signal ?? new AbortController().signal,
    onBytes: () => {},
  });
  return dest;
}

export const VAD_FILE = 'silero_vad.onnx';
export const VAD_SHA256 = '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6';
const MARKER = '.installed.json';
const STALL_MS = 60_000;
const DISK_MARGIN_BYTES = 64 * 1024 * 1024;
const PROGRESS_EVERY_MS = 200;

// ── Paths ───────────────────────────────────────────────────────────────────

/** `<dataDir>/models/speech/<model id>`, by default the 0.6B's `dictation-en-0.6b`. */
export function kelpieDictationDir(dataDir: string, model: DictationModel = DICTATION_EN): string {
  return path.join(dataDir, 'models', 'speech', model.id);
}

/** Minnow's install (the 110M), reused in place: `~/.minnow/models/speech/dictation-en`. */
export function minnowDictationDir(home = os.homedir()): string {
  return path.join(home, '.minnow', 'models', 'speech', DICTATION_EN_110M.id);
}

/**
 * The bundled Silero VAD. `KELPIE_VAD_PATH` wins (the packager sets it, or
 * core sets it from `process.resourcesPath`); otherwise
 * `<resourcesPath>/voice/silero_vad.onnx` in a packaged Electron app when it
 * exists; otherwise `packages/voice/resources/silero_vad.onnx` in a checkout.
 */
export function bundledVadPath(): string {
  const fromEnv = process.env.KELPIE_VAD_PATH?.trim();
  if (fromEnv) return fromEnv;
  const resourcesPath = (process as { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === 'string' && resourcesPath) {
    const packaged = path.join(resourcesPath, 'voice', VAD_FILE);
    if (fs.existsSync(packaged)) return packaged;
  }
  try {
    return fileURLToPath(new URL(`../resources/${VAD_FILE}`, import.meta.url));
  } catch {
    // Bundled to CommonJS without import.meta: the packager must set KELPIE_VAD_PATH.
    return path.resolve(VAD_FILE);
  }
}

// ── Resolve ─────────────────────────────────────────────────────────────────

export type VoiceModelSource = 'kelpie' | 'minnow';

export type ResolveVoiceModelsResult =
  | {
      status: 'ready';
      models: VoiceModelPaths;
      source: VoiceModelSource;
      /** Id of the dictation model found (`dictation-en-0.6b` or `dictation-en`). */
      model: string;
      /**
       * Set when a fallback was found but the default model is not installed:
       * installDictationModel would put it in `installDir`.
       */
      upgrade?: { model: string; installDir: string; downloadBytes: number };
    }
  | {
      status: 'missing';
      /** What is missing: the dictation model, the VAD, or both. */
      missing: Array<'dictation' | 'vad'>;
      /** Where installDictationModel would put the dictation model. */
      installDir: string;
      /** Bytes a dictation install downloads (0 when only the VAD is missing). */
      downloadBytes: number;
      /** Folders that were checked for the dictation model. */
      searched: string[];
      message: string;
    };

export interface ResolveVoiceModelsOptions {
  dataDir: string;
  /** Override the Minnow folder (tests). Pass null to skip Minnow. */
  minnowDir?: string | null;
  /** Override the VAD path. Default: bundledVadPath(). */
  vadPath?: string;
}

/** True when every model file is in `dir` at its pinned size (default: the 0.6B's files). */
export function hasDictationFiles(dir: string, files: readonly ModelFile[] = DICTATION_EN.archive.files): boolean {
  return files.every((file) => {
    try {
      return fs.statSync(path.join(dir, file.name)).size === file.bytes;
    } catch {
      return false;
    }
  });
}

/**
 * Find the speech models. Search order for the dictation model:
 * `<dataDir>/models/speech/dictation-en-0.6b` (the default), then the 110M
 * fallback in `<dataDir>/models/speech/dictation-en`, then Minnow's 110M
 * (used in place, never copied); otherwise a structured "missing" result.
 * A fallback comes back `ready` with `upgrade` set.
 */
export function resolveVoiceModels(options: ResolveVoiceModelsOptions): ResolveVoiceModelsResult {
  const installDir = kelpieDictationDir(options.dataDir);
  const minnowDir = options.minnowDir === undefined ? minnowDictationDir() : options.minnowDir;
  const vadPath = options.vadPath ?? bundledVadPath();
  const candidates: Array<{ dir: string; source: VoiceModelSource; model: DictationModel }> = DICTATION_MODELS.map((model) => ({
    dir: kelpieDictationDir(options.dataDir, model),
    source: 'kelpie' as const,
    model,
  }));
  if (minnowDir) candidates.push({ dir: minnowDir, source: 'minnow', model: DICTATION_EN_110M });

  const found = candidates.find((candidate) => hasDictationFiles(candidate.dir, candidate.model.archive.files));
  const vadOk = fs.existsSync(vadPath);
  if (found && vadOk) {
    const ready: ResolveVoiceModelsResult = {
      status: 'ready',
      models: { dictationDir: found.dir, vadPath },
      source: found.source,
      model: found.model.id,
    };
    if (found.model !== DICTATION_EN) {
      ready.upgrade = { model: DICTATION_EN.id, installDir, downloadBytes: DICTATION_EN.archive.bytes };
    }
    return ready;
  }
  const missing: Array<'dictation' | 'vad'> = [];
  if (!found) missing.push('dictation');
  if (!vadOk) missing.push('vad');
  const parts: string[] = [];
  if (!found) parts.push(`The ${DICTATION_EN.label.toLowerCase()} model is not installed (${formatMb(DICTATION_EN.archive.bytes)} download).`);
  if (!vadOk) parts.push(`The voice activity model is missing at ${vadPath}.`);
  return {
    status: 'missing',
    missing,
    installDir,
    downloadBytes: found ? 0 : DICTATION_EN.archive.bytes,
    searched: candidates.map((c) => c.dir),
    message: parts.join(' '),
  };
}

// ── Install ─────────────────────────────────────────────────────────────────

export type InstallPhase = 'checking' | 'downloading' | 'verifying' | 'extracting' | 'installing' | 'done';

export interface InstallProgress {
  phase: InstallPhase;
  received: number;
  total: number;
}

export interface InstallDictationModelOptions {
  dataDir: string;
  /** Which model to install. Default: DICTATION_EN (the 0.6B). */
  model?: DictationModel;
  onProgress?: (progress: InstallProgress) => void;
  signal?: AbortSignal;
  /** Override the archive (tests use a local fixture). Default: the model's archive. */
  archive?: ArchiveSpec;
  /** Override the free-space check (tests). */
  freeBytes?: (dir: string) => Promise<number>;
}

export class InstallError extends Error {
  readonly code: 'insufficient_disk_space' | 'checksum_mismatch' | 'download_failed' | 'extract_failed' | 'aborted';
  constructor(code: InstallError['code'], message: string) {
    super(message);
    this.name = 'InstallError';
    this.code = code;
  }
}

/**
 * Download, verify and install an English dictation model (default: the
 * 0.6B) into `<dataDir>/models/speech/<model id>`. Resolves with that folder.
 *
 * Steps: check free space; download to `<staging>/<model id>.tar.bz2.part`
 * (a later attempt resumes it with an HTTP range); verify the SHA-256; unpack
 * only the model files with `/usr/bin/tar -xjf` into a work folder; check
 * every file's size; write a marker; rename the work folder into place.
 */
export async function installDictationModel(options: InstallDictationModelOptions): Promise<string> {
  const model = options.model ?? DICTATION_EN;
  const archive = options.archive ?? model.archive;
  const signal = options.signal ?? new AbortController().signal;
  const onProgress = throttle(options.onProgress ?? (() => {}));
  const dest = kelpieDictationDir(options.dataDir, model);
  const total = archive.bytes;

  onProgress({ phase: 'checking', received: 0, total }, true);
  if (hasDictationFiles(dest, archive.files) && fs.existsSync(path.join(dest, MARKER))) {
    onProgress({ phase: 'done', received: total, total }, true);
    return dest;
  }
  throwIfAborted(signal);

  const speechRoot = path.dirname(dest);
  const staging = path.join(speechRoot, '.staging');
  await fsp.mkdir(staging, { recursive: true });

  const archivePath = path.join(staging, `${model.id}.tar.bz2`);
  const already = (await fsp.stat(archivePath).catch(() => null))?.size === archive.bytes;
  const partBytes = (await fsp.stat(`${archivePath}.part`).catch(() => null))?.size ?? 0;
  const unpackedBytes = archive.files.reduce((n, f) => n + f.bytes, 0);
  const needBytes = (already ? 0 : archive.bytes - Math.min(partBytes, archive.bytes)) + unpackedBytes + DISK_MARGIN_BYTES;
  const free = await (options.freeBytes ?? freeDiskBytes)(staging);
  if (free < needBytes) {
    throw new InstallError(
      'insufficient_disk_space',
      `Not enough disk space for the ${model.label.toLowerCase()} model: it needs ${formatMb(needBytes)}, ${formatMb(free)} is free.`,
    );
  }

  await downloadFile({
    urls: archive.urls,
    dest: archivePath,
    bytes: archive.bytes,
    sha256: archive.sha256,
    signal,
    onBytes: (received) => onProgress({ phase: 'downloading', received, total }),
    onVerify: () => onProgress({ phase: 'verifying', received: total, total }, true),
  });

  onProgress({ phase: 'extracting', received: total, total }, true);
  const work = path.join(staging, `${model.id}.work`);
  await fsp.rm(work, { recursive: true, force: true });
  const raw = path.join(work, '.archive');
  await fsp.mkdir(raw, { recursive: true });
  const members = archive.files.map((file) => `${archive.root}/${file.name}`);
  await extractTarBz2(archivePath, raw, members, signal);
  for (const file of archive.files) {
    await fsp.rename(path.join(raw, archive.root, file.name), path.join(work, file.name)).catch(() => {});
  }
  await fsp.rm(raw, { recursive: true, force: true });
  for (const file of archive.files) {
    const stat = await fsp.stat(path.join(work, file.name)).catch(() => null);
    if (!stat || stat.size !== file.bytes) {
      throw new InstallError('extract_failed', `The downloaded ${model.label.toLowerCase()} model is incomplete (${file.name}).`);
    }
  }
  throwIfAborted(signal);

  onProgress({ phase: 'installing', received: total, total }, true);
  await fsp.writeFile(
    path.join(work, MARKER),
    JSON.stringify({ id: model.id, sha256: archive.sha256, installedAt: new Date().toISOString() }),
  );
  // Swap into place: the old folder (if any) moves aside first, so `dest` is
  // either the complete old install or the complete new one.
  const aside = `${dest}.old-${process.pid}-${Date.now()}`;
  const hadOld = await fsp.rename(dest, aside).then(() => true, () => false);
  try {
    await fsp.rename(work, dest);
  } catch (error) {
    if (hadOld) await fsp.rename(aside, dest).catch(() => {});
    throw error;
  }
  if (hadOld) await fsp.rm(aside, { recursive: true, force: true });
  await fsp.rm(archivePath, { force: true });
  // Removed only when empty: another model's install may be using it.
  await fsp.rmdir(staging).catch(() => {});
  onProgress({ phase: 'done', received: total, total }, true);
  return dest;
}

/** Free bytes on the volume holding `dir`. */
export async function freeDiskBytes(dir: string): Promise<number> {
  const stats = await fsp.statfs(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

/** The system bsdtar: `/usr/bin/tar` on macOS, `tar.exe` in System32 on Windows (10 1803+). */
export function systemTar(): string {
  if (process.platform === 'win32') return path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  return '/usr/bin/tar';
}

/** Run the system `tar -xjf` for the listed members only. */
export function extractTarBz2(archivePath: string, cwd: string, members: string[], signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new InstallError('aborted', 'The install was cancelled.'));
      return;
    }
    // bsdtar refuses absolute paths and `..` by default; listing members
    // limits what is written to the model files.
    const child = spawn(systemTar(), ['-xjf', archivePath, '-C', cwd, ...members], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.once('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new InstallError('extract_failed', `Could not unpack the model: ${error.message}`));
    });
    child.once('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) reject(new InstallError('aborted', 'The install was cancelled.'));
      else if (code === 0) resolve();
      else reject(new InstallError('extract_failed', `Could not unpack the model (tar exited ${code}): ${stderr.trim()}`));
    });
  });
}

export interface DownloadOptions {
  urls: string[];
  dest: string;
  bytes: number;
  sha256: string;
  signal: AbortSignal;
  onBytes: (received: number) => void;
  onVerify?: () => void;
}

/**
 * Download one file to `<dest>.part`, resuming an earlier partial download,
 * check its SHA-256, then rename it to `dest`. Each URL is tried twice; a
 * minute without data counts as a failure.
 */
export async function downloadFile(options: DownloadOptions): Promise<void> {
  const { urls, dest, bytes, sha256, signal, onBytes } = options;
  if (await fileMatches(dest, bytes, sha256)) {
    onBytes(bytes);
    return;
  }
  const part = `${dest}.part`;
  let lastError: Error = new Error('No download address');
  for (const url of urls) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      throwIfAborted(signal);
      try {
        await fetchToFile(url, part, bytes, signal, onBytes);
        options.onVerify?.();
        const actual = await hashFile(part);
        if (sha256 && actual !== sha256) {
          await fsp.rm(part, { force: true });
          lastError = new InstallError('checksum_mismatch', `The downloaded file did not match its checksum (got ${actual}).`);
          continue;
        }
        await fsp.rename(part, dest);
        return;
      } catch (error) {
        if (signal.aborted) throw new InstallError('aborted', 'The install was cancelled.');
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }
  }
  if (lastError instanceof InstallError) throw lastError;
  throw new InstallError('download_failed', `Could not download the voice model: ${lastError.message}`);
}

async function fileMatches(file: string, bytes: number, sha256: string): Promise<boolean> {
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat || stat.size !== bytes) return false;
  return !sha256 || (await hashFile(file)) === sha256;
}

export async function hashFile(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function fetchToFile(url: string, part: string, bytes: number, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
  let start = (await fsp.stat(part).catch(() => null))?.size ?? 0;
  if (start > bytes) {
    await fsp.rm(part, { force: true });
    start = 0;
  }
  if (start === bytes) {
    onBytes(bytes);
    return;
  }
  const stall = new AbortController();
  const combined = AbortSignal.any([signal, stall.signal]);
  let stallTimer = setTimeout(() => stall.abort(), STALL_MS);
  const resetStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => stall.abort(), STALL_MS);
  };
  try {
    const response = await fetch(url, {
      headers: start ? { Range: `bytes=${start}-` } : {},
      redirect: 'follow',
      signal: combined,
    });
    if (response.status === 416) {
      await fsp.rm(part, { force: true });
      throw new Error('The server refused to resume the download');
    }
    if (!response.ok || !response.body) throw new Error(`The server answered ${response.status}`);
    if (start && response.status !== 206) start = 0;
    let received = start;
    onBytes(received);
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > bytes) {
          callback(new Error(`The download is larger than expected (${bytes} bytes)`));
          return;
        }
        resetStall();
        onBytes(received);
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
      counter,
      fs.createWriteStream(part, { flags: start ? 'a' : 'w' }),
      { signal: combined },
    );
    if (received !== bytes) throw new Error(`The download ended early (${received} of ${bytes} bytes)`);
  } catch (error) {
    if (stall.signal.aborted && !signal.aborted) throw new Error('The download stalled');
    throw error;
  } finally {
    clearTimeout(stallTimer);
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new InstallError('aborted', 'The install was cancelled.');
}

function throttle(fn: (p: InstallProgress) => void): (p: InstallProgress, force?: boolean) => void {
  let last = 0;
  let lastPhase: InstallPhase | null = null;
  return (progress, force = false) => {
    const now = Date.now();
    if (!force && progress.phase === lastPhase && now - last < PROGRESS_EVERY_MS) return;
    last = now;
    lastPhase = progress.phase;
    try {
      fn(progress);
    } catch {
      // a throwing progress callback must not break the install
    }
  };
}

export function formatMb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
}
