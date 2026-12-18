import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFailureReason } from '../src/models/llama.ts';
import { shardFiles } from '../src/models/locate.ts';
import { ModelManager } from '../src/models/manager.ts';
import { defaultProfilesDir, fitsMachine, loadProfile, TIERS, type Profile } from '../src/models/profiles.ts';

test('split GGUFs download every shard', () => {
  assert.deepEqual(shardFiles('Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf'), ['Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf', 'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf']);
  assert.deepEqual(shardFiles('Qwen3.6-35B-A3B-Q4_K_M.gguf'), ['Qwen3.6-35B-A3B-Q4_K_M.gguf']);
});

test('every candidate fits the smallest Mac of its tier', () => {
  const GiB = 2 ** 30;
  for (const tier of TIERS) {
    const p = loadProfile(tier);
    for (const c of p.pilot.candidates) assert.ok(fitsMachine(c, p.memGB[0] * GiB), `${tier} at ${p.memGB[0]} GB: ${c.name} ${c.quant}`);
  }
  const qwen4 = loadProfile('pro').pilot.candidates.find((c) => c.name.startsWith('Qwen4'))!;
  assert.equal(fitsMachine(qwen4, 64 * GiB), true, '34.5 GB runs on a 64 GB Mac');
  assert.equal(fitsMachine(qwen4, 32 * GiB), false);
  assert.equal(fitsMachine(loadProfile('compact').pilot.candidates[0], 16 * GiB), true, 'a 9B Q4 runs on a 16 GB MacBook Air');
});

test('load failures name the line of this run that says why', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kelpie-log-'));
  const log = path.join(dir, 'llama.log');
  fs.writeFileSync(log, 'old run: error from yesterday\n');
  const start = fs.statSync(log).size;
  fs.appendFileSync(log, "llama_model_loader: loaded meta data\nllama_model_load: error loading model: unknown model architecture: 'qwen4'\nmain: exiting due to model loading error\n");
  assert.equal(loadFailureReason(log, start), 'main: exiting due to model loading error');
  fs.writeFileSync(log, 'only info\n');
  assert.equal(loadFailureReason(log), 'only info');
  assert.equal(loadFailureReason(path.join(dir, 'missing.log')), null);
});

/** A Mac with a fake llama-server that always quits while loading. */
function setup(tweak: (p: Profile) => Profile = (p) => p, memBytes = 64 * 2 ** 30) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kelpie-models-'));
  const dataDir = path.join(root, 'data');
  const resourcesDir = path.join(root, 'resources');
  fs.mkdirSync(path.join(resourcesDir, 'llama'), { recursive: true });
  fs.cpSync(defaultProfilesDir(), path.join(resourcesDir, 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(resourcesDir, 'llama', 'llama-server'), '#!/bin/sh\necho "llama_model_load: error loading model: tensor data is not within file bounds"\nexit 1\n', { mode: 0o755 });
  const profile = tweak(loadProfile('pro'));
  const manager = new ModelManager({ dataDir, resourcesDir, profile, memBytes, settings: () => ({}) as never, emit: () => {}, log: () => {} });
  const put = (repo: string, file: string, bytes: Buffer) => {
    const dir = path.join(dataDir, 'models', repo.replace('/', '--'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), bytes);
  };
  return { manager, profile, put };
}

/** Serves `files` (by basename) like the Hugging Face resolve endpoint. */
function fakeHub(files: Record<string, Buffer>): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const body = files[path.basename(new URL(String(input)).pathname)];
    if (!body) return new Response(null, { status: 404 });
    const sha = crypto.createHash('sha256').update(body).digest('hex');
    if (init?.method === 'HEAD') return new Response(null, { status: 302, headers: { location: 'https://cdn.example/x', 'x-linked-size': String(body.length), 'x-linked-etag': `"${sha}"` } });
    return new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

const gguf = (size: number, fill = 1) => Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(size - 4, fill)]);

test('weights on disk that do not fit this Mac are not used', () => {
  const { manager, profile, put } = setup(undefined, 32 * 2 ** 30);
  const qwen4 = profile.pilot.candidates.find((c) => c.name.startsWith('Qwen4'))!;
  for (const f of shardFiles(qwen4.file)) put(qwen4.repo, f, gguf(2 * 2 ** 20));
  manager.relocate();
  assert.equal(manager.model, null);
  const fits = profile.pilot.candidates.find((c) => c.name.startsWith('Qwen3.6'))!;
  assert.equal(manager.status()[0].name, `${fits.name} ${fits.quant}`, 'offers the largest model that fits instead');
});

test('weights on disk that fit this Mac are used', () => {
  const { manager, profile, put } = setup();
  const qwen4 = profile.pilot.candidates.find((c) => c.name.startsWith('Qwen4'))!;
  for (const f of shardFiles(qwen4.file)) put(qwen4.repo, f, gguf(2 * 2 ** 20));
  manager.relocate();
  assert.equal(manager.model?.spec.file, qwen4.file);
});

test('a damaged model file is downloaded again, not swapped for another model', async () => {
  const small = (p: Profile): Profile => ({ ...p, pilot: { ...p.pilot, candidates: p.pilot.candidates.map((c) => ({ ...c, approxBytes: 2 ** 20 })) } });
  const { manager, profile, put } = setup(small);
  const spec = profile.pilot.candidates.find((c) => c.name.startsWith('Qwen3.6'))!;
  const good = gguf(2 * 2 ** 20);
  const vision = gguf(2 * 2 ** 20, 2);
  // A cut-off copy: right header, wrong size.
  put(spec.repo, spec.file, good.subarray(0, 1.5 * 2 ** 20));
  put(spec.mmproj!.repo, spec.mmproj!.file, vision);
  const restore = fakeHub({ [spec.file]: good, [spec.mmproj!.file]: vision });
  try {
    manager.relocate();
    assert.equal(manager.model?.spec.file, spec.file);
    await assert.rejects(manager.prewarm('system'), (e: Error) => e.message.startsWith(`${spec.file} is damaged (`));
    assert.match(manager.status()[0].detail ?? '', /Try Again downloads it again/);
    await manager.prepare();
    assert.equal(manager.model?.spec.file, spec.file, 'same model');
    assert.deepEqual(fs.readFileSync(manager.model!.model), good, 'same file, downloaded again intact');
  } finally {
    restore();
    manager.shutdown();
  }
});

test('an intact model llama.cpp cannot load is reported, not re-downloaded or swapped', async () => {
  const { manager, profile, put } = setup();
  const spec = profile.pilot.candidates.find((c) => c.name.startsWith('Qwen3.6'))!;
  const good = gguf(2 * 2 ** 20);
  put(spec.repo, spec.file, good);
  const restore = fakeHub({ [spec.file]: good });
  try {
    manager.relocate();
    await assert.rejects(manager.prewarm('system'), /llama\.cpp could not load .*tensor data is not within file bounds/);
    assert.equal(manager.model?.spec.file, spec.file);
    await manager.prepare();
    assert.deepEqual(fs.readFileSync(manager.model!.model), good, 'left alone');
  } finally {
    restore();
    manager.shutdown();
  }
});
