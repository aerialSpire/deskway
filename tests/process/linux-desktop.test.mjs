// The browser's end-to-end areas (tests/e2e) against a Linux computer's virtual desktop, which needs
// no screen, person or window of this machine: a server, a host and the AI client of their own, and
// a headless browser. It needs the packages of scripts/install-linux-desktop.sh and, besides the
// programs harness.mjs names, DESKWAY_TEST_BROWSER; DESKWAY_TEST_AREAS chooses other areas.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { rig, until, user } from './harness.mjs';

const password = 'linux desktop test 47';
const { DESKWAY_TEST_AREAS: areas = 'session,input,ai,keyboard,clipboard,transfer,takeover,lifecycle,devices,touch,layout', DESKWAY_TEST_BROWSER: chrome, DESKWAY_TEST_HOST, DESKWAY_TEST_SERVER } = process.env;

test('the virtual desktop is seen, used and given to an AI client through the browser', { timeout: 2400000 }, async (t) => {
  assert.ok(chrome, 'Set DESKWAY_TEST_BROWSER');
  const r = await rig(t);
  const origin = 'http://localhost:' + r.port;
  await r.runServer();
  await r.redeem(password, user, origin);
  assert.equal(await r.enroll(password, origin).closed, 0);
  r.runHost();
  const desktop = (what) => promisify(execFile)(DESKWAY_TEST_HOST, ['desktop', what], { env: r.env });
  await until(() => desktop('start').then(() => true, () => false), 'the desktop started', 120);

  const secret = join(r.dir, 'password'), shots = join(r.dir, 'shots');
  mkdirSync(shots);
  writeFileSync(secret, password);
  const run = spawn(process.execPath, [fileURLToPath(new URL('../e2e/run.mjs', import.meta.url)), '--browser', chrome, '--url', origin,
    '--user', user, '--password-file', secret, '--host-exe', DESKWAY_TEST_HOST, '--home', r.home, '--out', shots,
    '--server-exe', DESKWAY_TEST_SERVER, '--server-state', r.state, '--areas', areas,
    // Chrome refuses its sandbox to root, as whom a container runs.
    ...process.getuid() === 0 ? ['--browser-arg=--no-sandbox'] : []], { stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  run.stdout.setEncoding('utf8').on('data', (text) => { said += text; });
  const [code] = await once(run, 'close');
  t.diagnostic(said);
  assert.equal(code, 0, said.split('\n').filter((line) => line.startsWith('FAIL')).join('\n'));
});
