// The browser's end-to-end areas (tests/e2e) against a Linux computer's virtual desktop, which needs
// no screen, person or window of this machine: a server, a host and the AI client of their own, and
// a headless browser. It needs the packages of scripts/install-linux-desktop.sh and, besides the
// programs harness.mjs names, DESKWAY_TEST_BROWSER; DESKWAY_TEST_AREAS chooses the areas.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { freePort } from '../ports.mjs';
import { rig, until, user } from './harness.mjs';

const password = 'linux desktop test 47';
const AREAS = 'session,input,ai,keyboard,clipboard,transfer,takeover,lifecycle,devices,touch,layout,members,security,i18n,vitals,panel,pwa,admission,relay,host-restart,first-use,scan-open,file-stream,manage';
const { DESKWAY_TEST_AREAS = AREAS, DESKWAY_TEST_BROWSER: chrome, DESKWAY_TEST_HOST, DESKWAY_TEST_SERVER } = process.env;
const chosen = DESKWAY_TEST_AREAS.split(',');

// The relay area needs a server and a host that know no other way than the server's own relay.
desktopTest('the virtual desktop is seen, used and given to an AI client through the browser', chosen.filter((area) => area !== 'relay'));
desktopTest('the relay alone carries the virtual desktop', chosen.filter((area) => area === 'relay'), {
  server: async () => ['-public-ip', '127.0.0.1', '-turn-port', String(await freePort()), '-turn-allow-private-for-tests'],
  host: { DESKWAY_TEST_RELAY: 'udp' },
});

function desktopTest(name, areas, { server = () => [], host } = {}) {
  if (areas.length) test(name, { timeout: 2400000 }, async (t) => runAreas(t, areas.join(), await server(), host));
}

async function runAreas(t, areas, serverArgs, hostVars) {
  assert.ok(chrome, 'Set DESKWAY_TEST_BROWSER');
  const r = await rig(t);
  // A home folder of the test's own: what the computer receives and the browser downloads goes with it.
  r.env.HOME = join(r.dir, 'person');
  mkdirSync(r.env.HOME);
  const origin = 'http://localhost:' + r.port;
  await r.runServer(...serverArgs);
  await r.redeem(password, user, origin);
  assert.equal(await r.enroll(password, origin).closed, 0);
  r.runHost(hostVars);
  const desktop = (what) => promisify(execFile)(DESKWAY_TEST_HOST, ['desktop', what], { env: r.env });
  await until(() => desktop('start').then(() => true, () => false), 'the desktop started', 120);

  const secret = join(r.dir, 'password'), shots = join(r.dir, 'shots');
  mkdirSync(shots);
  writeFileSync(secret, password);
  const run = spawn(process.execPath, [fileURLToPath(new URL('../e2e/run.mjs', import.meta.url)), '--browser', chrome, '--url', origin,
    '--user', user, '--password-file', secret, '--host-exe', DESKWAY_TEST_HOST, '--home', r.home, '--out', shots,
    '--server-exe', DESKWAY_TEST_SERVER, '--server-state', r.state, '--areas', areas,
    // Chrome refuses its sandbox to root, as whom a container runs.
    ...process.getuid() === 0 ? ['--browser-arg=--no-sandbox'] : []], { env: r.env, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  run.stdout.setEncoding('utf8').on('data', (text) => { said += text; });
  const [code] = await once(run, 'close');
  t.diagnostic(said);
  assert.equal(code, 0, said.split('\n').filter((line) => line.startsWith('FAIL')).join('\n'));
}
