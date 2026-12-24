import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { computerKey, passwordKeys, rekeyUpdate } from '../../web/static/js/core/host-key.js';
import { listen } from '../ports.mjs';
import { hash, readJSON as read, rig, until, user } from './harness.mjs';

const password = 'first process test 42';
const nextPassword = 'second process test 75';
const resetPassword = 'reset process test 92';

test('enrollment and rekey survive Host and server restarts', { timeout: 90000 }, async (t) => {
  const r = await rig(t);
  const { backend, config, env, home, post, runHost, runServer, state } = r;
  const staged = join(home, 'enrollment.pending.json');
  let enrollmentCommitted;
  let ackHeld;
  const sockets = new Set();
  const proxy = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url, backend);
    if (url.pathname === '/api/host/ack' && ackHeld) {
      const reached = ackHeld;
      ackHeld = null;
      incoming.resume();
      reached();
      return;
    }
    const forward = request(url, { method: incoming.method, headers: incoming.headers }, (response) => {
      if (url.pathname === '/api/host/enroll' && !url.search && response.statusCode === 200 && enrollmentCommitted) {
        const reached = enrollmentCommitted;
        enrollmentCommitted = null;
        response.resume();
        response.on('end', reached);
        return;
      }
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    forward.on('error', () => outgoing.destroy());
    incoming.pipe(forward);
  });
  proxy.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  proxy.on('upgrade', (incoming, client, head) => {
    const forward = request(new URL(incoming.url, backend), { headers: incoming.headers });
    forward.on('upgrade', (response, upstream, rest) => {
      client.write('HTTP/1.1 101 Switching Protocols\r\n' +
        Object.entries(response.headers).map(([name, value]) => `${name}: ${value}\r\n`).join('') + '\r\n');
      if (rest.length) client.write(rest);
      if (head.length) upstream.write(head);
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroy());
      upstream.on('error', () => client.destroy());
      client.on('error', () => upstream.destroy());
      upstream.pipe(client).pipe(upstream);
    });
    forward.on('response', () => client.destroy());
    forward.on('error', () => client.destroy());
    forward.end();
  });
  const origin = 'http://localhost:' + await listen(proxy);
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => proxy.close(done));
  });

  const redeem = (secret, name) => r.redeem(secret, name, origin);
  const enroll = (secret) => r.enroll(secret, origin);
  const snapshot = (id, token) => fetch(backend + '/api/host/sync?id=' + id, {
    headers: { authorization: 'Bearer ' + token },
  }).then((res) => res.json());

  let server = await runServer();
  const original = await redeem(password, user);
  const badPassword = enroll('incorrect password 31');
  assert.notEqual(await badPassword.closed, 0);
  assert.equal(existsSync(staged), false, 'an invalid first attempt never stages an enrollment');
  for (let i = 0; i < 9; i++) {
    const token = randomBytes(32).toString('hex');
    const result = await post('/api/host/enroll', {
      user, login: original.login, epoch: 1, id: randomBytes(16).toString('hex'), token_hash: hash(token), name: 'Other computer ' + i,
    });
    assert.equal(result.status, 200);
  }
  const committed = new Promise((done) => { enrollmentCommitted = done; });
  const interrupted = enroll(password);
  await committed;
  const first = read(staged);
  assert.equal(existsSync(config), false);
  await interrupted.stop();
  await server.stop();
  server = await runServer();
  const retried = enroll(password);
  assert.equal(await retried.closed, 0, retried.log);
  const { id, token, enrollment } = read(config);
  assert.equal(id, first.host);
  assert.equal(token, first.token);
  assert.equal(enrollment.epoch, 1);
  assert.equal(Object.keys(read(state).hosts).length, 10);

  const next = await passwordKeys(nextPassword, original.salt, origin);
  const plan = await (await fetch(backend + '/api/password', { headers: { cookie: original.cookie } })).json();
  const updates = {};
  for (const host of plan.computers) {
    const key = await computerKey(original.hostRoot, enrollment.account, host.id);
    const newKey = await computerKey(next.hostRoot, enrollment.account, host.id);
    updates[host.id] = await rekeyUpdate(enrollment.account, host.id, plan.epoch, key, newKey);
  }
  assert.equal((await post('/api/password', {
    current_login: original.login, new_login: next.login, epoch: plan.epoch, computers: plan.computers, updates,
  }, { cookie: original.cookie })).status, 204);
  const awaitingAck = new Promise((done) => { ackHeld = done; });
  let lock;
  let lockClosed;
  if (process.platform === 'linux') {
    lock = spawn('flock', [join(home, 'host-config.lock'), 'sh', '-c', 'echo locked; read release']);
    lockClosed = once(lock, 'exit');
    t.after(() => lock.stdin.end());
    await once(lock.stdout, 'data');
  }
  let running = runHost();
  if (lock) {
    await until(() => running.log.includes('connected'), 'the host to connect while its config is locked');
    const toggle = r.start('HOST', ['remote-access', 'off'], env);
    await sleep(150);
    assert.equal(read(config).enrollment.epoch, 1);
    assert.equal(read(config).remote_access, true);
    lock.stdin.end('release\n');
    assert.deepEqual(await lockClosed, [0, null]);
    assert.equal(await toggle.closed, 0, toggle.log);
    assert.equal(read(config).remote_access, false);
  }
  await awaitingAck;
  assert.equal(read(config).enrollment.epoch, 2);
  assert.equal((await snapshot(id, token)).queue.length, 1);
  await running.stop();
  await server.stop();
  server = await runServer();
  running = runHost();
  await until(async () => (await snapshot(id, token)).queue?.length === undefined
    && read(state).hosts[id].key_epoch === 2, 'the retried acknowledgement');
  assert.equal(read(config).enrollment.epoch, 2);
  await running.stop();

  const replaced = new Promise((done) => { enrollmentCommitted = done; });
  const interruptedReplacement = enroll(nextPassword);
  await replaced;
  const overdue = read(staged);
  assert.notEqual(overdue.host, id);
  await interruptedReplacement.stop();
  await redeem(resetPassword);
  const fresh = enroll(resetPassword);
  assert.equal(await fresh.closed, 0, fresh.log);
  const replacement = read(config);
  assert.notEqual(replacement.id, overdue.host);
  assert.equal(replacement.enrollment.epoch, 3);
  assert.equal((await snapshot(overdue.host, overdue.token)).status, 'removed');
  assert.equal(Object.keys(read(state).hosts).length, 10);

  const transportKey = join(home, 'host-key');
  writeFileSync(transportKey, Buffer.alloc(31, 1));
  const damaged = runHost();
  await until(() => damaged.log.includes('transport key unavailable'), 'the damaged transport key to be refused');
  await damaged.stop();
  assert.equal(readFileSync(transportKey).length, 31);
  const repair = enroll(resetPassword);
  assert.equal(await repair.closed, 0, repair.log);
  assert.equal(readFileSync(transportKey).length, 32);
  assert.equal((await snapshot(replacement.id, replacement.token)).status, 'removed');
});
