import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

globalThis.document = { getElementById: () => null, addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });

const { captureSetupLink } = await import('../../web/static/js/views/setup.js');

const code = 'a'.repeat(43);
const password = 'my new password';
const fields = { name: 'owner' };
const keys = { login: 'login-proof' };

function openLink(derive = async () => keys, save = async (response) => response) {
  globalThis.location = new URL('https://desk.example/setup#c=' + code);
  globalThis.history = {
    state: null,
    replaceState(_state, _title, path) { globalThis.location = new URL(path, location); },
  };
  return captureSetupLink(derive, save);
}

test('the setup view strips the fragment before any request and sends the code once', async (t) => {
  const requests = [];
  const { promise: reply, resolve: finish } = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(location.hash, '');
    requests.push({ path, ...options });
    if (options.method === 'GET') return Response.json({ kind: 'reset', name: 'friend' });
    return reply;
  });

  const link = openLink();
  assert.equal(location.href, 'https://desk.example/setup');
  assert.equal(requests.length, 0);
  assert.deepEqual(await (await link.details()).json(), { kind: 'reset', name: 'friend' });
  assert.equal(requests[0].path, '/api/setup?c=' + createHash('sha256').update(code).digest('hex'));
  assert.ok(!JSON.stringify(requests[0]).includes(code));
  const redeeming = link.redeem(password, fields);
  assert.equal(await link.redeem(password, fields), undefined);
  finish(new Response(null, { status: 204 }));
  assert.equal((await redeeming).status, 204);
  assert.equal(await link.redeem(password, fields), undefined);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].path, '/api/setup');
  assert.equal(requests[1].method, 'POST');
  assert.deepEqual(JSON.parse(requests[1].body), { code, ...fields, login: keys.login });
});

test('setup derives keys before posting and keeps them after the server commits', async (t) => {
  const steps = [];
  t.mock.method(globalThis, 'fetch', async (_path, { method, body }) => {
    if (method === 'GET') return Response.json({ kind: 'setup', salt: 'salt' });
    steps.push('post');
    assert.equal(JSON.parse(body).login, keys.login);
    return Response.json({ account: 'account', login_id: 'login', epoch: 1 });
  });
  const link = openLink(async (...parameters) => {
    assert.deepEqual(parameters, [password, 'salt', 'https://desk.example']);
    steps.push('derive');
    return keys;
  }, async (response, derived) => {
    assert.equal(derived, keys);
    steps.push('save');
    return response;
  });
  assert.equal(await link.redeem(password, fields), undefined);
  await link.details();
  assert.equal((await link.redeem(password, fields)).status, 200);
  assert.deepEqual(steps, ['derive', 'post', 'save']);
});
