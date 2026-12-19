import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.KELPIE_PLATFORM = 'win32';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kelpie-idle-'));
// Keep these tests out of the user's real log folder.
process.env.LOCALAPPDATA = tmp;
const { Kelpie } = await import('../src/kelpie.ts');
const { ModelManager, warmUpText } = await import('../src/models/manager.ts');
const { loadProfile } = await import('../src/models/profiles.ts');

type Event = { type: string; taskId?: string; phase?: string; ok?: boolean; state?: string };

function kelpie() {
  const events: Event[] = [];
  const k = new Kelpie({ dataDir: fs.mkdtempSync(path.join(tmp, 'data-')), resourcesDir: null, bridgePath: null, appVersion: 'test', voice: false, emit: (e) => events.push(e as Event) });
  const say = (text: string) => (k as unknown as { onSpokenCommand(t: string, i: object): void }).onSpokenCommand(text, { via: 'conversation', addressedAt: 0 });
  return { k, events, say };
}

test('words that start no task are followed by idle, so the app does not show "thinking" forever', () => {
  for (const text of ['Stop.', 'Okay.', 'Pause.']) {
    const { events, say } = kelpie();
    say(text);
    const final = events.findIndex((e) => e.type === 'voice.final');
    const idle = events.findIndex((e) => e.type === 'task.phase' && e.phase === 'idle' && e.taskId === '');
    assert.ok(final >= 0 && idle > final, text);
  }
});

test('a "stop" heard live with nothing running also ends in idle', () => {
  const { k, events } = kelpie();
  (k as unknown as { onSpokenStop(): void }).onSpokenStop();
  assert.equal(events.at(-1)?.phase, 'idle');
});

test('a task that cannot start is reported, not only logged', async () => {
  const { events, say } = kelpie(); // no driver connected
  say('Write an email to Dana');
  await new Promise((r) => setImmediate(r));
  assert.equal(events.at(-1)?.type, 'task.done');
  assert.equal(events.at(-1)?.ok, false);
});

test('a PC runs a screen-sized prompt after restoring the prefix; a Mac does not', async () => {
  const bodies: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      bodies.push(body);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"x"}}]}\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const [platform, calls] of [['win32', 1], ['darwin', 0]] as const) {
      process.env.KELPIE_PLATFORM = platform;
      bodies.length = 0;
      const states: string[] = [];
      const m = new ModelManager({ dataDir: fs.mkdtempSync(path.join(tmp, 'm-')), resourcesDir: null, profile: loadProfile('pro'), settings: () => ({}) as never, emit: () => states.push(m.status()[0].state), log: () => {} });
      (m as unknown as { server: object }).server = { running: true, endpoint: { url, apiKey: 'k', model: 'pilot', llamaExtensions: true }, restoreSlot: async () => true, stop() {} };
      await m.prewarm('system prompt');
      assert.equal(bodies.length, calls, platform);
      if (calls) {
        assert.ok(bodies[0].includes('system prompt') && bodies[0].includes('#220'));
        assert.deepEqual(states, ['loading', 'warm']);
      }
      m.shutdown();
    }
  } finally {
    process.env.KELPIE_PLATFORM = 'win32';
    server.close();
  }
  assert.ok(warmUpText().length > 4000 && warmUpText().length < 10_000);
});
