import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { aiDeviceTag, mcpDecision, mcpRequest, remoteDiagnostics, remotePending, remoteStageKey } from '../../web/static/js/mcp-approval.js';

const en = JSON.parse(readFileSync(new URL('../../web/static/i18n/en.json', import.meta.url), 'utf8'));

test('only the OAuth approval page uses the request handle', () => {
  for (const [path, request] of [['/?mcp=a', 'a'], ['/?request=a', null], ['/oauth/authorize?mcp=a', null]]) {
    assert.equal(mcpRequest(new URL(path, 'https://desk.example')), request);
  }
});

test('device tags distinguish a remote application from a local AI client', () => {
  for (const [row, tag] of [
    [{ device: { role: 'ai' }, remote_mcp: true }, 'devices.tagRemoteMcp'],
    [{ device: { role: 'ai' } }, 'devices.tagAI'],
    [{ device: {} }, null],
  ]) assert.equal(aiDeviceTag(row), tag);
});

test('approval signs the prepared device and denial needs no signature', async () => {
  const device = { cred: 'application', role: 'ai' };
  const proof = { by: 'browser', ts: 123, sig: 'signature' };
  for (const approve of [true, false]) {
    const calls = [];
    const redirect = approve ? 'https://app.example/?code=1' : 'https://app.example/?error=access_denied';
    assert.equal(await mcpDecision('request-id', approve, async (body) => {
      calls.push(body);
      const result = body.action === 'prepare' ? { device, endorsed: 122 } : { redirect };
      return { ok: true, json: async () => result };
    }, async (actual, least) => {
      assert(approve);
      assert.equal(least, 123);
      assert.equal(actual, device);
      return proof;
    }), redirect);
    assert.deepEqual(calls.map(({ request, action, proof }) => [request, action, proof]),
      approve ? [['request-id', 'prepare', undefined], ['request-id', 'approve', proof]] : [['request-id', 'cancel', undefined]]);
  }
});

test('failed preparation surfaces the server or network error without signing', async () => {
  for (const [code, respond] of [
    ['grant_limit', () => ({ ok: false, json: async () => ({ error: 'grant_limit' }) })],
    ['network_error', () => { throw new TypeError('connection reset'); }],
  ]) {
    await assert.rejects(mcpDecision('request-id', true, async ({ action }) => {
      assert.equal(action, 'prepare');
      return respond();
    }, async () => assert.fail('signature requested')), { message: code });
  }
});

test('remote stages map to their own text and only pending stages poll', () => {
  for (const [stage, key, pending = false] of [
    ['waiting_approval', 'remote.waiting', true],
    ['approved', 'remote.approved', true],
    ['token_issued', 'remote.tokenIssued', true],
    ['connected', 'remote.connected'],
    ['cancelled', 'remote.cancelled'],
    ['failed', 'remote.failed'],
    ['request_expired', 'remote.requestExpired'],
    ['code_expired', 'remote.codeExpired'],
    [undefined, 'remote.none'],
  ]) {
    assert.equal(remoteStageKey(stage), key);
    assert.equal(remotePending(stage), pending);
    assert.ok(en[key]);
  }
});

test('remote diagnostics serialize only the allowed fields', () => {
  const info = { origin: 'https://desk.example', address: 'https://desk.example/mcp', browserAgent: 'Test browser', t: (key) => en[key] };
  const progress = {
    name: 'Example app', callback: '127.0.0.1:3123', loopback: true, stage: 'approved',
    client_agent: 'Test client', error: 'invalid_grant', started: 1767225600, updated: 1767225601,
    state: 'secret state', code: 'secret code', request: 'secret key', token: 'secret token',
    cookies: 'secret cookies', device_key: 'secret device key', password: 'secret password',
    redirect: 'http://127.0.0.1:3123/callback?code=secret', code_until: 1767225720,
  };
  assert.deepEqual(remoteDiagnostics(progress, info).split('\n'), [
    'Deskway server origin: https://desk.example',
    'Access method: remote MCP (HTTPS)',
    'MCP address: https://desk.example/mcp',
    'Stage: approved',
    'Application name: Example app',
    'Client: Test client',
    `Error: invalid_grant (${en['remote.invalidGrant']})`,
    'Callback address: 127.0.0.1:3123',
    'Loopback callback: yes',
    'Started: 2026-01-01T00:00:00.000Z',
    'Updated: 2026-01-01T00:00:01.000Z',
    'Browser user agent: Test browser',
  ]);
  assert.match(remoteDiagnostics(null, info), /Client: not reported/);
});

test('the remote copy button copies exactly the MCP address and only selects the mode', async () => {
  const address = 'https://desk.example:8443/mcp';
  const writes = [];
  const requests = [];
  const globals = {
    document: {
      getElementById() {}, addEventListener() {},
      createElement() {
        return { append() {}, setAttribute() {}, addEventListener(event, listener) { this[event] = listener; } };
      },
    },
    matchMedia: () => ({ matches: false }),
    MutationObserver: class {},
    fetch: async (url) => { requests.push(url); },
  };
  const restore = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  try {
    Object.assign(globalThis, globals);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => writes.push(text) } });
    const { openAiRemote } = await import('../../web/static/js/views/ai-remote.js');
    const view = openAiRemote({ remote_mcp: address }, () => {});
    let selected = false;
    const [, button] = view.card(() => { selected = true; });
    await button.click();
    assert.equal(selected, true);
    assert.deepEqual(writes, [address]);
    assert.deepEqual(requests, []);
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else delete navigator.clipboard;
    for (const [name, descriptor] of restore) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
