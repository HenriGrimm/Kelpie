import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CoreEvent } from '@kelpie/protocol';
import { loadFailureReason } from '../src/models/llama.ts';
import { ModelManager, shardFiles } from '../src/models/manager.ts';
import { loadProfile, defaultProfilesDir } from '../src/models/profiles.ts';

test('split GGUFs download every shard', () => {
  assert.deepEqual(shardFiles('Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf'), ['Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf', 'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf']);
  assert.deepEqual(shardFiles('Qwen3.6-35B-A3B-Q4_K_M.gguf'), ['Qwen3.6-35B-A3B-Q4_K_M.gguf']);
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

test('a model llama-server cannot load falls back to the next candidate', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kelpie-models-'));
  const dataDir = path.join(root, 'data');
  const resourcesDir = path.join(root, 'resources');
  fs.mkdirSync(path.join(resourcesDir, 'llama'), { recursive: true });
  fs.cpSync(defaultProfilesDir(), path.join(resourcesDir, 'profiles'), { recursive: true });
  const binary = path.join(resourcesDir, 'llama', 'llama-server');
  fs.writeFileSync(binary, "#!/bin/sh\necho \"llama_model_load: error loading model: unknown model architecture: 'qwen4'\"\nexit 1\n", { mode: 0o755 });

  const profile = loadProfile('pro');
  const [first, qwen4] = profile.pilot.candidates;
  assert.match(qwen4.name, /Qwen4/);
  // Only the Qwen4 weights are on disk (as when LM Studio already has them).
  const store = path.join(dataDir, 'models', qwen4.repo.replace('/', '--'));
  fs.mkdirSync(store, { recursive: true });
  for (const f of shardFiles(qwen4.file)) {
    fs.writeFileSync(path.join(store, f), '');
    fs.truncateSync(path.join(store, f), 2 * 1024 * 1024);
  }

  const events: CoreEvent[] = [];
  const manager = new ModelManager({ dataDir, resourcesDir, profile, settings: () => ({}) as never, emit: (e) => events.push(e), log: () => {} });
  assert.equal(manager.model?.spec.file, qwen4.file);

  await assert.rejects(manager.prewarm('system'), /exited during load: .*unknown model architecture/);
  const [row] = manager.status();
  assert.equal(row.state, 'error');
  assert.match(row.detail ?? '', new RegExp(`Download & Prepare gets ${first.name.replace(/\./g, '\\.')}`));
  // The next prepare downloads the tier's first candidate instead of retrying Qwen4.
  assert.equal(manager.model, null);
  assert.equal(row.name, first.name);
  manager.shutdown();
});
