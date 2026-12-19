import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';

import { apiUrl, PROVIDERS, providerById, validKeyRef } from '@kelpie/protocol';

import { chat } from '../src/models/chat.ts';

describe('provider presets', () => {
  it('have unique ids, API base addresses and valid key names', () => {
    const ids = new Set<string>();
    for (const p of PROVIDERS) {
      assert.ok(!ids.has(p.id), `duplicate ${p.id}`);
      ids.add(p.id);
      assert.match(p.id, /^[a-z0-9-]+$/);
      const u = new URL(p.url);
      if (p.local) {
        assert.equal(p.keyRef, '');
        assert.equal(u.hostname, 'localhost');
      } else {
        assert.equal(u.protocol, 'https:', `${p.id} must use https`);
        assert.ok(validKeyRef(p.keyRef), `${p.id} key name`);
        assert.match(p.keyPage ?? '', /^https:\/\//, `${p.id} key page`);
      }
      assert.ok(!/\/(chat\/completions|models)\/?$/.test(p.url), `${p.id} url is a base, not a route`);
    }
    for (const id of ['opencode-zen', 'opencode-go', 'openrouter', 'deepseek']) assert.ok(providerById(id), id);
    assert.equal(providerById('nope'), undefined);
    assert.equal(providerById(undefined), undefined);
  });

  it('key names are environment-variable words', () => {
    assert.ok(validKeyRef('OPENROUTER_API_KEY'));
    assert.ok(!validKeyRef(''));
    assert.ok(!validKeyRef('../x'));
    assert.ok(!validKeyRef('1ABC'));
    assert.ok(!validKeyRef(42));
  });
});

describe('apiUrl', () => {
  it('adds /v1 to a bare host, as before', () => {
    assert.equal(apiUrl('http://127.0.0.1:8123', 'chat/completions'), 'http://127.0.0.1:8123/v1/chat/completions');
    assert.equal(apiUrl('http://studio.local:1234/', 'models'), 'http://studio.local:1234/v1/models');
  });

  it('treats an address with a path as the API base', () => {
    assert.equal(apiUrl('http://studio.local:1234/v1', 'chat/completions'), 'http://studio.local:1234/v1/chat/completions');
    assert.equal(apiUrl('https://openrouter.ai/api/v1/', 'chat/completions'), 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(apiUrl('https://generativelanguage.googleapis.com/v1beta/openai', 'models'), 'https://generativelanguage.googleapis.com/v1beta/openai/models');
    assert.equal(apiUrl('https://api.z.ai/api/paas/v4', 'chat/completions'), 'https://api.z.ai/api/paas/v4/chat/completions');
  });

  it('accepts a full route pasted as the address', () => {
    assert.equal(apiUrl('https://api.deepseek.com/v1/chat/completions', 'chat/completions'), 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(apiUrl('https://api.deepseek.com/v1/chat/completions', 'models'), 'https://api.deepseek.com/v1/models');
  });
});

describe('chat against an API base with a path', () => {
  it('posts to {base}/chat/completions with the bearer key', async () => {
    let seen: { url?: string; auth?: string } = {};
    const server = http.createServer((req, res) => {
      seen = { url: req.url, auth: req.headers.authorization };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const r = await chat({ url: `http://127.0.0.1:${port}/api/v1`, model: 'm', apiKey: 'sk-test', llamaExtensions: false }, { messages: [{ role: 'user', content: 'hi' }], maxTokens: 4 });
      assert.equal(r.text, 'ok');
      assert.equal(seen.url, '/api/v1/chat/completions');
      assert.equal(seen.auth, 'Bearer sk-test');
    } finally {
      server.close();
    }
  });
});
