// Real programs talking to each other on this machine, without a browser: a server and a host with
// their own state in a temporary folder, the account's requests as its web client signs them, and
// the AI client. DESKWAY_TEST_SERVER, DESKWAY_TEST_HOST and DESKWAY_TEST_CLI name the built programs.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { keyCode } from '../../web/static/js/core/auth-messages.js';
import { approvalTranscript, computerKey, keyMAC, macUpdate, passwordKeys, updateID } from '../../web/static/js/core/host-key.js';
import { PROTOCOL_VERSION } from '../../web/static/js/core/proto.js';
import { freePort } from '../ports.mjs';

const exec = promisify(execFile);
const program = (name) => {
  const path = process.env[`DESKWAY_TEST_${name}`];
  assert.ok(path, `Set DESKWAY_TEST_${name} to the built program`);
  return resolve(path);
};
export const user = 'owner';
export const hash = (value) => createHash('sha256').update(value).digest('hex');
export const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8'));

export async function until(check, description, seconds = 10) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  assert.fail('Timed out waiting for ' + description);
}

// One test's programs and folder, ended and removed with it.
export async function rig(t) {
  const dir = mkdtempSync(join(tmpdir(), 'deskway-process-'));
  const state = join(dir, 'state.json');
  const home = join(dir, 'host');
  const env = { ...process.env, DESKWAY_HOME: home };
  const children = [];
  const undo = [];
  t.after(async () => {
    for (const step of undo.reverse()) await step();
    for (const child of children.reverse()) {
      await child.stop();
      if (child.log) t.diagnostic(child.log.trim());
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  function start(name, args, vars = process.env) {
    const proc = spawn(program(name), args, { env: vars, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const closed = new Promise((done, fail) => {
      proc.once('close', done);
      proc.once('error', fail);
    });
    const child = { proc, closed, log: '', out: '', stop: async () => { proc.kill(); await closed; } };
    proc.stderr.setEncoding('utf8').on('data', (chunk) => { child.log += chunk; });
    proc.stdout.setEncoding('utf8').on('data', (chunk) => { child.out += chunk; });
    children.push(child);
    return child;
  }

  const port = await freePort();
  const backend = 'http://127.0.0.1:' + port;
  return {
    dir, state, home, env, port, backend, start, config: join(home, 'host.json'),
    // What to undo while the programs still run, the latest first.
    undo: (step) => undo.push(step),
    async runServer(...args) {
      const running = start('SERVER', ['-listen', '127.0.0.1:' + port, '-data', state, ...args]);
      await until(async () => (await fetch(backend).catch(() => null))?.ok, 'the server');
      return running;
    },
    post: (path, body, headers) => fetch(backend + path, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    }),
    // Sets the account's password through an administrator's link, as the setup page of `origin` does.
    async redeem(secret, name, origin) {
      const { stdout } = await exec(program('SERVER'), ['admin-link', '-data', state, '-url', origin]);
      const code = new URLSearchParams(new URL(stdout.trim()).hash.slice(1)).get('c');
      const details = await (await fetch(backend + '/api/setup?c=' + hash(code))).json();
      const keys = await passwordKeys(secret, details.salt, origin);
      const result = await this.post('/api/setup', { code, name, login: keys.login });
      assert.equal(result.status, 200);
      return { ...keys, salt: details.salt, cookie: result.headers.get('set-cookie').split(';')[0] };
    },
    enroll: (secret, origin) => start('HOST', ['enroll', '--server', origin, '--user', user, '--name', 'Test Host', '--allow-remote'],
      { ...env, DESKWAY_PASSWORD: secret }),
    runHost: (vars) => start('HOST', process.platform === 'win32' ? ['net', '--dev'] : [], { ...env, ...vars }),
  };
}

// A signed-in browser: what the server tells it, and what its person decides, signed with the
// account's keys as web/static/js/core/ai-grants.js does.
export async function browser(t, { backend, account, keys }) {
  const headers = { cookie: keys.cookie, origin: backend, 'content-type': 'application/json' };
  const request = (method, path, body) => fetch(backend + path, { method, headers, body: body && JSON.stringify(body) });
  const seen = { devices: [], approvals: [], audit: null };
  const socket = new WebSocket(`${backend.replace('http', 'ws')}/ws/client?v=${PROTOCOL_VERSION}`, { headers });
  socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, caps: [] }));
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.type in seen) seen[message.type] = message[message.type] ?? message.page; };
  t.after(() => socket.close());
  const signed = async (host, update) => macUpdate(await computerKey(keys.hostRoot, account, host), account, host, { id: updateID(), ...update });
  const grant = (host, { id, ai_id, key, epoch }) => signed(host, { kind: 'ai-grant', epoch, ai_id, grant: id, key });

  return {
    request, seen,
    device: (test, description, seconds) => until(() => seen.devices.find(test), description, seconds),
    // What AI clients did on `device`, by its host's record.
    async record({ host, id }) {
      seen.audit = null;
      socket.send(JSON.stringify({ type: 'auditreq', device: host, probe: updateID(), query: { limit: 200, target: id } }));
      return (await until(() => seen.audit, 'the record of AI calls')).calls;
    },
    // Lets the AI client waiting with `code` in.
    async approve(code) {
      assert.equal((await request('POST', '/api/ai/window')).status, 200);
      const waiting = await until(() => seen.approvals[0], 'the AI client to ask');
      assert.equal(await keyCode(waiting.device.key), code);
      const { epoch, computers } = await (await request('GET', '/api/password')).json();
      const approval = { id: updateID(), ai_id: waiting.device.cred, key: waiting.device.key, epoch };
      approval.mac = await keyMAC(keys.aiRoot, approvalTranscript(account, approval));
      const updates = Object.fromEntries(await Promise.all(computers.map(async ({ id }) =>
        [id, await grant(id, approval)])));
      const result = await request('POST', '/api/approvals', { id: waiting.id, allow: true, approval, epoch, updates });
      assert.equal(result.status, 204, await result.text());
    },
    // One device's switch, ready to send; `change` alters what is signed.
    async signSwitch(device, { level, browser: view = true, admin = false }, change) {
      const { epoch, counter, resume } = await (await request('GET', `/api/devices/${device.id}/switch`)).json();
      return signed(device.host, { kind: 'device-switch', epoch, counter: counter + 1, device: device.id, allow: !!level,
        ...(level && { level }), browser: view, admin, ...(level && resume && { resume }), ...change });
    },
    sendSwitch: async (id, update, grants = []) => (await request('POST', `/api/devices/${id}/switch`, { switch: update, grants })).status,
    // With the AI clients let in before the device's host was there, as the page sends them.
    async setSwitch(device, access) {
      const { missing } = await (await request('GET', `/api/devices/${device.id}/switch`)).json();
      const grants = await Promise.all((access.level ? missing : []).map((approval) => grant(device.host, approval)));
      assert.equal(await this.sendSwitch(device.id, await this.signSwitch(device, access), grants), 204);
    },
  };
}
