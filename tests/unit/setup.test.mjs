import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

globalThis.document = { getElementById: () => null, addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });
Object.defineProperty(navigator, 'locks', { value: { request: (_name, action) => action() }, configurable: true });

const { serverIdentity, signInWithPassword } = await import('../../web/static/js/core/controller-login.js');
const { api, onUnauthorized, setClientLogin, signedOut } = await import('../../web/static/js/core/net.js');
const { captureSetupLink } = await import('../../web/static/js/pages/setup.js');

const code = 'a'.repeat(43);
const password = 'my new password';
const fields = { name: 'owner' };
const keys = { login: 'login-proof' };

test('the hub identity maps TLS aliases on the matching port', () => {
  const hub = new URL('https://first.local:8443');
  const other = new URL('https://second.local:8443');
  const claim = { local_ca: 'a'.repeat(64), local_origin: hub.origin };
  assert.equal(serverIdentity(claim, hub), hub.origin);
  assert.equal(serverIdentity(claim, other), other.origin);
  assert.equal(serverIdentity(claim, new URL('https://localhost:8443')), hub.origin);
  assert.equal(serverIdentity(claim, new URL('https://192.168.0.1:8443')), hub.origin);
  assert.equal(serverIdentity(claim, new URL('https://[fd00::1]:8443')), hub.origin);
  for (const origin of ['https://localhost:8444', 'http://192.168.0.1:8443', 'https://desk.example:8443']) {
    assert.equal(serverIdentity(claim, new URL(origin)), origin);
  }
  const loopback = new URL('https://localhost:8443');
  assert.equal(serverIdentity({ local_ca: claim.local_ca }, loopback), loopback.origin);
  assert.equal(serverIdentity({ local_origin: hub.origin + '/login' }, loopback), loopback.origin);
});

test('the login header is confined to same-origin API paths without redirects', async (t) => {
  const send = t.mock.method(globalThis, 'fetch', () => new Response());
  setClientLogin('current');
  t.after(() => setClientLogin());
  for (const path of ['https://desk.example/api/me', '//other.example/api/me', '/setup', 'api/me',
    '/api/../me', '/api/members/../me', '/api/.%2E/me', '/api/%2e', '/api/..\\me',
    '/api/.\t./me', '/api/me#other', new URL('https://other.example/api/me')]) {
    await assert.rejects(api('GET', path), /Invalid API path/);
  }
  assert.equal(send.mock.callCount(), 0);
  const path = '/api/login/salt?user=a%2Fb%26c';
  await api('GET', path);
  const [url, options] = send.mock.calls[0].arguments;
  assert.equal(url, path);
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.get('X-Deskway-Login'), 'current');
});

test('a delayed unauthorized response cannot sign out the replacement login', async (t) => {
  const stale = Promise.withResolvers();
  const handled = [];
  onUnauthorized(() => handled.push('sign out'));
  t.after(() => { onUnauthorized(() => {}); setClientLogin(); });
  t.mock.method(globalThis, 'fetch', (_, { headers }) => {
    return headers.get('X-Deskway-Login') === 'old' ? stale.promise : Promise.resolve(new Response(null, { status: 401 }));
  });
  setClientLogin('old');
  const request = api('GET', '/api/devices');
  setClientLogin('new');
  stale.resolve(new Response(null, { status: 401 }));
  await assert.rejects(request, signedOut);
  assert.deepEqual(handled, []);
  await assert.rejects(api('GET', '/api/devices'), signedOut);
  assert.deepEqual(handled, ['sign out']);
});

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

test('setup redemption waits for the previous sign-in to finish saving its keys', async (t) => {
  let end = Promise.resolve();
  t.mock.method(navigator.locks, 'request', (name, run) => {
    assert.equal(name, 'deskway-controller-login');
    const action = end.then(run);
    end = action.catch(() => {});
    return action;
  });
  const steps = [];
  const responseBody = Promise.withResolvers();
  const responseHeaders = Promise.withResolvers();
  globalThis.localStorage = {
    setItem() { steps.push('password keys saved'); },
  };
  globalThis.indexedDB = {
    open() {
      const opening = {
        result: {
          close() {},
          transaction() {
            const transaction = { objectStore: () => ({ put: () => ({}) }) };
            queueMicrotask(() => transaction.oncomplete());
            return transaction;
          },
        },
      };
      queueMicrotask(() => opening.onsuccess());
      return opening;
    },
  };
  t.after(() => { delete globalThis.indexedDB; delete globalThis.localStorage; });
  t.mock.method(globalThis, 'fetch', async (path, { method }) => {
    if (path.startsWith('/api/login/salt')) return Response.json({ salt: 'AAAAAAAAAAAAAAAAAAAAAA' });
    if (method === 'GET') return Response.json({ kind: 'setup', salt: 'salt' });
    if (path === '/api/login') {
      steps.push('password cookie');
      responseHeaders.resolve();
      return { ok: true, status: 200, json: () => responseBody.promise };
    }
    steps.push('setup cookie');
    return Response.json({ account: 'another account', login_id: 'new login', epoch: 1 });
  });
  globalThis.location = new URL('https://desk.example/');
  const signingIn = signInWithPassword('owner', password);
  await responseHeaders.promise;

  const deriving = Promise.withResolvers();
  const link = openLink(async () => {
    deriving.resolve();
    return keys;
  }, async (response) => {
    steps.push('setup keys saved');
    return response;
  });
  await link.details();
  const redeeming = link.redeem(password, fields);
  await deriving.promise;
  assert.deepEqual(steps, ['password cookie']);
  responseBody.resolve({ account: 'original account', login_id: 'first login', epoch: 1, logout_token: 'a'.repeat(64) });
  await Promise.all([signingIn, redeeming]);
  assert.deepEqual(steps, ['password cookie', 'password keys saved', 'setup cookie', 'setup keys saved']);
});
