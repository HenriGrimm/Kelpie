import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { idleUnloadMinutes, type Settings } from '@kelpie/protocol';

process.env.KELPIE_PLATFORM = 'darwin';
const { ModelManager } = await import('../src/models/manager.ts');
const { loadProfile } = await import('../src/models/profiles.ts');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kelpie-unload-'));

test('idle unload follows the setting, else the profile', () => {
  assert.equal(idleUnloadMinutes({}, 10), 10);
  assert.equal(idleUnloadMinutes({}, null), null);
  assert.equal(idleUnloadMinutes({ unloadWhenIdle: false, unloadAfterMin: 5 }, 10), null);
  assert.equal(idleUnloadMinutes({ unloadWhenIdle: true }, null), 15);
  assert.equal(idleUnloadMinutes({ unloadWhenIdle: true }, 30), 30);
  assert.equal(idleUnloadMinutes({ unloadWhenIdle: true, unloadAfterMin: 5 }, null), 5);
  assert.equal(idleUnloadMinutes({ unloadAfterMin: 5 }, 10), 5);
});

function manager(settings: Partial<Settings>, busy = () => false) {
  let stopped = 0;
  const m = new ModelManager({ dataDir: fs.mkdtempSync(path.join(tmp, 'm-')), resourcesDir: null, profile: loadProfile('pro'), settings: () => settings as Settings, busy: () => busy(), emit: () => {}, log: () => {} });
  const load = () => {
    (m as unknown as { server: object }).server = { running: true, stop: () => stopped++ };
    (m as unknown as { prefixKey: string }).prefixKey = 'sys-abc.bin';
    (m as unknown as { located: object }).located = { model: '/models/a.gguf' };
    m.touch();
  };
  return { m, load, stopped: () => stopped, loaded: () => !!(m as unknown as { server: object | null }).server };
}

test('the model unloads after the chosen idle time, and the saved prefix is kept for the next load', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { m, load, stopped, loaded } = manager({ unloadWhenIdle: true, unloadAfterMin: 5 });
  load();
  t.mock.timers.tick(4 * 60_000);
  m.touch(); // a request: the countdown starts again
  t.mock.timers.tick(4 * 60_000);
  assert.ok(loaded());
  t.mock.timers.tick(60_000);
  assert.equal(stopped(), 1);
  assert.ok(!loaded());
  assert.deepEqual((m as unknown as { unloadedPrefix: object }).unloadedPrefix, { key: 'sys-abc.bin', model: '/models/a.gguf' });
  m.shutdown();
});

test('turned off, the model stays loaded however long Kelpie is idle', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settings: Partial<Settings> = { unloadWhenIdle: false };
  const { m, load, loaded } = manager(settings);
  load();
  t.mock.timers.tick(24 * 60 * 60_000);
  assert.ok(loaded());
  // Turned on later: counts from then.
  settings.unloadWhenIdle = true;
  settings.unloadAfterMin = 10;
  m.touch();
  t.mock.timers.tick(10 * 60_000);
  assert.ok(!loaded());
  m.shutdown();
});

test('a busy Kelpie (a task, a card, the user talking) is not idle', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let busy = true;
  const { m, load, loaded } = manager({ unloadWhenIdle: true, unloadAfterMin: 5 }, () => busy);
  load();
  t.mock.timers.tick(15 * 60_000);
  assert.ok(loaded());
  busy = false;
  t.mock.timers.tick(5 * 60_000);
  assert.ok(!loaded());
  m.shutdown();
});

test('the profile default applies until the user chooses (Pro keeps the model, Compact unloads after 10 min)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pro = manager({});
  pro.load();
  t.mock.timers.tick(60 * 60_000);
  assert.ok(pro.loaded());
  pro.m.shutdown();
  const compact = new ModelManager({ dataDir: fs.mkdtempSync(path.join(tmp, 'm-')), resourcesDir: null, profile: loadProfile('compact'), settings: () => ({}) as Settings, emit: () => {}, log: () => {} });
  assert.equal(compact.idleUnloadMin, 10);
  compact.shutdown();
});

