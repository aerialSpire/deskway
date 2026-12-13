import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importMAC } from '../../web/static/js/core/host-key.js';
import { loginKeys, scopedLogout } from '../../web/static/js/core/login-keys.js';

function storage() {
  const marker = new Map();
  const keys = new Map();
  const store = loginKeys({
    storage: {
      getItem: (name) => marker.get(name),
      setItem: (name, value) => marker.set(name, value),
      removeItem: (name) => marker.delete(name),
    },
    async transaction(_mode, action) {
      const request = action({
        get: (slot) => ({ result: keys.get(slot) }),
        put: (value, slot) => keys.set(slot, value),
        delete: (slot) => keys.delete(slot),
      });
      request.onsuccess?.();
      return request.result;
    },
  });
  return { store, marker, keys };
}

const first = { account: 'account', login_id: 'first', epoch: 1, logout_token: 'a'.repeat(64) };
const second = { account: 'another account', login_id: 'second', epoch: 1, logout_token: 'b'.repeat(64) };
async function keys() {
  return {
    hostRoot: await importMAC(new Uint8Array(32).fill(1)),
    aiRoot: await importMAC(new Uint8Array(32).fill(2)),
  };
}

test('clearing either storage area invalidates the login binding', async () => {
  const { store, marker, keys: db } = storage();
  const roots = await keys();
  for (const area of [marker, db]) {
    await store.save(first, roots);
    assert.equal((await store.read(first)).hostRoot, roots.hostRoot);
    assert.equal(await store.read({ ...first, epoch: 2 }), null);
    assert.equal(await store.read({ ...first, account: 'other' }), null);
    area.clear();
    assert.equal(await store.read(first), null);
  }
});

test('a delayed logout is scoped to its own login and keeps the replacement keys', async () => {
  const { store } = storage();
  const roots = await keys();
  await store.save(first, roots);
  const oldPage = await store.read(first);
  const cookieBinding = { account: second.account, login_id: second.login_id, epoch: second.epoch };
  assert.equal(await store.read(cookieBinding), null);
  await assert.rejects(scopedLogout(cookieBinding, async (_path, options) => {
    assert.equal(options.credentials, 'same-origin');
    assert.deepEqual(JSON.parse(options.body), { login_id: 'second' });
    return new Response(null, { status: 503 });
  }), /503/);
  await store.save(second, roots);
  await store.forget(first);
  assert.equal(await store.read(first), null);
  assert.equal((await store.read(second)).aiRoot, roots.aiRoot);
  await scopedLogout(oldPage, async (path, options) => {
    assert.equal(path, '/api/logout');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(JSON.parse(options.body), { login_id: 'first', logout_token: first.logout_token });
    return new Response(null, { status: 204 });
  });
});
