// End-to-end tests: drives a headless browser against a running server and host over the
// Chrome DevTools Protocol. Runs every area (tests/e2e/*.test.mjs) in order, or the ones named
// with --areas and those they need. Reports video metrics only; it never saves screen frames.
//
//   node tests/e2e/run.mjs --browser PATH --url URL --user NAME --password-file FILE
//     --host-exe PATH --home DIR --out DIR
//     [--devtools-port 9333] [--areas auth,session,...] [--server-exe PATH --server-state FILE]
// --user and --password-file identify an account with a password and an enrolled desktop host.
// The areas adapt to the computer's reported displays, capabilities, workspace access and OS.
// Devices issues admin recovery links using --server-exe and --server-state.
// URL must use a host name such as localhost: Web Crypto needs a secure context.
// --areas host-restart kills and starts the host of --home: on macOS a host with that separate test
// profile, which it starts itself; on Linux the one running. Windows runs its host as services.
// --server-exe and --server-state add the check that a server restart keeps the session.
// --areas vitals saves list and detail screenshots when the computer reports vitals.
// --areas clipboard-host uses the real clipboard through a local Windows fixture.
// Run --areas scan-open against public-mode and local-mode test servers, each with its own
// --url, --user and --password-file. Use the HTTPS localhost address for local mode,
// with the guide and HTTPS listeners also reachable at a private IPv4 address.
// --areas relay --relay-tls uses only TURN over the HTTPS port. Start the host with
// DESKWAY_TEST_RELAY=tls and give --url the HTTPS address advertised for TURN.
// Silently drop the host's UDP and TCP traffic to the server's usual TURN port.
// Several runs can go side by side with their own --devtools-port and server --url.
// --areas first-use and file-stream start servers of their own from --server-exe; first-use also
// three hosts from --host-exe. On Windows, --areas windows-workspace does as first-use, under the
// signed-in, unlocked console account.
// --browser-arg=FLAG forwards a browser startup flag. It can be repeated.
import { Harness, options } from './harness.mjs';

// In the order they run. Every area but panel needs auth, which signs in `h.a` (the first
// device) and finds `h.hostId` (the test computer); the others share nothing else they rely on.
// An area that changes the account or the browser puts it back before it ends (devices: the
// passwords and names; i18n and layout: the language). `manage` removes the test computer from
// the account, so it runs last. `admission` replaces the sign-in of `h.a`.
// Those in OPT_IN run only when named: clipboard-host uses the real clipboard of the computer
// running the tests, relay needs a host started for it, and the others are not for every computer.
const AREAS = ['auth', 'session', 'transfer', 'clipboard', 'clipboard-host', 'keyboard', 'input', 'takeover', 'lifecycle', 'devices', 'members', 'touch', 'security', 'i18n', 'layout', 'vitals', 'panel', 'pwa', 'ai', 'admission', 'relay', 'host-restart', 'first-use', 'windows-workspace', 'scan-open', 'file-stream', 'manage'];
const OPT_IN = new Set(['clipboard-host', 'vitals', 'admission', 'relay', 'host-restart', 'first-use', 'windows-workspace', 'scan-open', 'file-stream']);
const opts = options();
const modules = Object.fromEntries(await Promise.all(AREAS.map(async (name) => [name, (await import(`./${name}.test.mjs`)).area])));
const wanted = new Set();
const add = (name) => {
  if (!modules[name]) throw new Error(`no area "${name}" (areas: ${AREAS.join(', ')})`);
  if (wanted.has(name)) return;
  for (const n of modules[name].needs || []) add(n);
  wanted.add(name);
};
for (const name of opts.areas || AREAS.filter((n) => !OPT_IN.has(n))) add(name);
if (wanted.has('scan-open')) opts.browserArgs.push('--host-resolver-rules=MAP *.local ~NOTFOUND');

const h = new Harness(opts);
let code = 1;
try {
  await h.launch();
  // On a Mac the area's host is this run's own from the start: the auth area needs it.
  if (wanted.has('host-restart') && process.platform === 'darwin') h.startTestHost();
  for (const name of AREAS.filter((n) => wanted.has(n))) {
    console.log(`---- ${name}`);
    await modules[name].run(h);
  }
  const errors = h.pages.flatMap((p) => p.errors);
  h.check('no uncaught page errors', errors.length === 0, errors.join(' | '));
  code = h.results.every((r) => r.ok) ? 0 : 1;
} catch (e) {
  console.log(`FAIL  ${e.message}`);
} finally {
  const passed = h.results.filter((r) => r.ok).length;
  const failed = h.results.length - passed || code;
  const skipped = h.skips.map(({ name, reason }) => `${name} (${reason})`).join(' | ');
  console.log(`\n${passed} PASS / ${failed} FAIL / ${h.skips.length} SKIP${skipped ? `  ${skipped}` : ''}`);
  await h.shutdown();
  process.exit(code);
}
