import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { computerKey, passwordKeys, rekeyUpdate } from '../../web/static/js/host-key.js';

const exec = promisify(execFile);
const [serverExe, hostExe] = ['DESKWAY_TEST_SERVER', 'DESKWAY_TEST_HOST'].map((name) => process.env[name]);
const password = 'first process test 42';
const nextPassword = 'second process test 75';
const resetPassword = 'reset process test 92';
const user = 'owner';
const hash = (value) => createHash('sha256').update(value).digest('hex');

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function until(check, description) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  assert.fail('Timed out waiting for ' + description);
}

test('enrollment and rekey survive Host and server restarts', { timeout: 90000 }, async (t) => {
  assert.ok(serverExe && hostExe, 'Set DESKWAY_TEST_SERVER and DESKWAY_TEST_HOST to the built binaries');
  const dir = mkdtempSync(join(tmpdir(), 'deskway-host-key-process-'));
  const state = join(dir, 'state.json');
  const home = join(dir, 'host');
  const config = join(home, 'host.json');
  const staged = join(home, 'enrollment.pending.json');
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const env = { ...process.env, DESKWAY_HOME: home };
  const children = [];
  const start = (exe, args, vars = process.env) => {
    const proc = spawn(resolve(exe), args, { env: vars, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    const closed = new Promise((done, fail) => {
      proc.once('close', done);
      proc.once('error', fail);
    });
    let log = '';
    proc.stderr.setEncoding('utf8').on('data', (chunk) => { log += chunk; });
    async function stop() { proc.kill(); await closed; }
    const child = { closed, stop, get log() { return log; } };
    children.push(child);
    return child;
  };

  const portReservation = createServer();
  const port = await listen(portReservation);
  await new Promise((done) => portReservation.close(done));
  const backend = 'http://127.0.0.1:' + port;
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
    for (const child of children.reverse()) {
      await child.stop();
      if (child.log) t.diagnostic(child.log.trim());
    }
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => proxy.close(done));
    rmSync(dir, { recursive: true, force: true });
  });

  const runServer = async () => {
    const running = start(serverExe, ['-listen', '127.0.0.1:' + port, '-data', state, '-fetch-clients=false']);
    await until(async () => (await fetch(backend).catch(() => null))?.ok, 'the server');
    return running;
  };
  const post = (path, body, headers) => fetch(backend + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const redeem = async (secret, name) => {
    const { stdout } = await exec(resolve(serverExe), ['admin-link', '-data', state, '-url', origin]);
    const code = new URLSearchParams(new URL(stdout.trim()).hash.slice(1)).get('c');
    const details = await (await fetch(backend + '/api/setup?c=' + hash(code))).json();
    const keys = await passwordKeys(secret, details.salt, origin);
    const result = await post('/api/setup', { code, name, login: keys.login });
    assert.equal(result.status, 200);
    return { ...keys, salt: details.salt, cookie: result.headers.get('set-cookie').split(';')[0] };
  };
  const enroll = (secret) => start(hostExe, ['enroll', '--server', origin, '--user', user, '--name', 'Test Host', '--allow-remote'],
    { ...env, DESKWAY_PASSWORD: secret });
  const runHost = () => start(hostExe, process.platform === 'win32' ? ['net', '--dev'] : [], env);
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
  assert.equal(Object.keys(read(state).devices).length, 10);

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
    const toggle = start(hostExe, ['remote-access', 'off'], env);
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
    && read(state).devices[id].key_epoch === 2, 'the retried acknowledgement');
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
  assert.equal(Object.keys(read(state).devices).length, 10);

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
