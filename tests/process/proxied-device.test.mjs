// An Android device a host reaches over ADB, end to end: found and turned on, let in by signed
// switches, and an app taken from the machine it was built on to that device by an AI client. The
// app is Deskway's own, which then signs the device in as a host of its own through its screens.
// It needs one device ready on the ADB server, DESKWAY_TEST_ADB_SERIAL naming it when there are
// several, `adb` on the PATH, and in DESKWAY_TEST_APK the built app; the app is removed again.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { browser, readJSON, rig, until, user } from './harness.mjs';

const password = 'device process test 31';
const { DESKWAY_TEST_APK: apk, DESKWAY_TEST_ADB_SERIAL: serial } = process.env;
const app = 'com.deskway.host';

test('a phone is turned on, let in, given an app, signed in with it and taken back', { timeout: 600000 }, async (t) => {
  assert.ok(apk, 'Set DESKWAY_TEST_APK');
  const r = await rig(t);
  const origin = 'http://localhost:' + r.port;
  let server = await r.runServer();
  const keys = await r.redeem(password, user, origin);
  assert.equal(await r.enroll(password, origin).closed, 0);
  // Windows leaves this to an administrator, not to enrolling.
  if (process.platform === 'win32') writeFileSync(r.config, JSON.stringify({ ...readJSON(r.config), remote_access: true }));
  let host = r.runHost();
  let page = await browser(t, { backend: r.backend, account: readJSON(r.config).enrollment.account, keys });
  const computer = await page.device((d) => d.form === 'computer' && d.online, 'the computer', 60);

  // The AI client signs in once, and every call is its own run, as a script on another machine makes it.
  const env = { ...process.env, DESKWAY_CLI_HOME: join(r.dir, 'ai') };
  const call = async (...args) => {
    const run = r.start('CLI', args, env);
    run.proc.stdin.end();
    const code = await run.closed;
    const { structuredContent, content } = args[0] === 'login' || args[0] === 'logout' ? {} : JSON.parse(run.out || '{}');
    return { code, content, text: run.out + run.log, error: structuredContent?.error,
      // A list comes as text alone.
      get value() { return structuredContent ?? JSON.parse(content[0].text); } };
  };
  // A call may come before the host has a switch just made: tried again, as its answer says.
  const deskway = (...args) => until(async () => {
    const answer = await call(...args);
    return answer.error !== 'sync_pending' && answer;
  }, 'the host to have the switch');
  const works = async (...args) => {
    const answer = await deskway(...args);
    assert.equal(answer.code, 0, `${args.join(' ')}: ${answer.text}`);
    return answer.value;
  };
  const refused = async (error, ...args) => {
    const answer = await deskway(...args);
    assert.notEqual(answer.code, 0, args.join(' '));
    assert.equal(answer.error, error, `${args.join(' ')}: ${answer.text}`);
  };
  await page.request('POST', '/api/ai/window');
  const login = r.start('CLI', ['login', '--server', origin, '--user', user, '--name', 'Build machine'], env);
  await page.approve(await until(() => login.log.concat(login.out).match(/Approval code: ([A-Z0-9-]{19})/)?.[1], 'the approval code', 30));
  assert.equal((await deskway('login', '--wait')).code, 0);
  // Its shared proxy runs on by itself, with a log of its own; signing out ends it.
  r.undo(async () => {
    t.diagnostic(readFileSync(join(env.DESKWAY_CLI_HOME, 'proxy.log'), 'utf8').trim());
    await deskway('logout');
  });

  // Found, it does nothing until a person turns it on; on, it still lets no AI client in.
  const found = await page.device((d) => d.access === 'adb' && d.online, 'the phone the computer found', 120);
  assert.equal(found.host, computer.id);
  assert.ok(!found.enabled && !found.caps?.length && !found.tools?.length, JSON.stringify(found));
  const listed = async (id) => JSON.parse((await deskway('devices')).content[0].text).find((d) => d.id === id);
  assert.equal(await listed(found.id), undefined, 'an AI client is not told of a device nobody turned on');
  assert.equal((await page.request('PUT', '/api/devices/' + found.id)).status, 204);
  let phone = await page.device((d) => d.id === found.id && d.enabled && d.tools?.length, 'the phone turned on', 60);
  await refused('ai_off', 'call', phone.id, 'screenshot');

  // A switch opens one device to one level: not the computer it is on, and not once it was replaced.
  const forComputer = await page.signSwitch(phone, { level: 'full' }, { device: computer.id });
  assert.notEqual(await page.sendSwitch(phone.id, forComputer), 204, 'a switch signed for another device');
  const view = await page.signSwitch(phone, { level: 'view' });
  assert.equal(await page.sendSwitch(phone.id, view), 204);
  const picture = join(r.dir, 'phone.jpg');
  await until(async () => (await deskway('screenshot', phone.id, picture)).code === 0, 'a picture of the phone', 60);
  assert.deepEqual([...readFileSync(picture).subarray(0, 2)], [0xff, 0xd8]);
  await refused('not_allowed', 'key', phone.id, 'home');
  await refused('not_allowed', 'run', phone.id, 'id');
  await refused('ai_off', 'run', computer.id, 'echo no');

  // From the build machine to the computer the phone is on, whose file app_install reads; then onto the phone.
  await page.setSwitch(phone, { level: 'full' });
  const there = join(r.dir, 'there.apk');
  await refused('not_allowed', 'install', phone.id, there);
  await page.setSwitch(computer, { level: 'full' });
  await until(async () => (await deskway('copy-to', computer.id, apk, there)).code === 0, 'the app copied to the computer', 60);
  assert.equal(statSync(there).size, statSync(apk).size);
  writeFileSync(join(r.dir, 'other.apk'), 'no app');
  for (const wrong of [join(r.dir, 'missing.apk'), join(r.dir, 'other.apk')]) assert.notEqual((await deskway('install', phone.id, wrong)).code, 0, wrong);
  await works('install', phone.id, there);
  r.undo(() => deskway('call', phone.id, 'app_uninstall', JSON.stringify({ app })));
  // Upright: on its side, the keyboard leaves the app a strip of the screen.
  const adb = (...args) => execFileSync('adb', [...(serial ? ['-s', serial] : []), ...args]);
  adb('shell', 'wm user-rotation lock 0');
  r.undo(() => adb('shell', 'wm user-rotation free'));
  await works('open', phone.id, app);

  // As a person does it: the server, the account and the password typed into the app, and its button pressed.
  // The phone reaches the server under the address the account was made for.
  adb('reverse', 'tcp:' + r.port, 'tcp:' + r.port);
  const elements = (node) => [node, ...(node.children ?? []).flatMap(elements)];
  const screen = async () => {
    const [window] = JSON.parse((await deskway('call', phone.id, 'windows')).content[0].text);
    const tree = await deskway('call', phone.id, 'ui_tree', JSON.stringify({ window: window.id, depth: 30 }));
    const all = tree.code === 0 ? elements(tree.value.root) : [];
    const said = all.map((e) => `${e.role} "${e.name ?? ''}" at ${e.x},${e.y} ${e.w}x${e.h}`).join('; ') || tree.text;
    return { window, all, said: `${window.app}, ${window.w}x${window.h}, shows ${said}` };
  };
  const orSay = (waiting) => waiting.catch(async (error) => { throw new Error(`${error.message}: ${(await screen()).said}`); });
  // What a field or a button says lies on it. The keyboard may lie over both: then the page is moved up.
  const act = async (name, change) => {
    const place = await orSay(until(async () => {
      const { window: { id, app: front, w, h }, all } = await screen();
      const element = all.find((e) => e.name === name);
      if (!element && front === app) adb('shell', `input swipe ${w >> 1} ${h >> 2} ${w >> 1} ${h >> 3} 300`);
      return element && { window: id, element: element.id };
    }, name + ' in the app', 60));
    return works('call', phone.id, 'ui_act', JSON.stringify({ ...place, ...change }));
  };
  const press = (name) => act(name, { action: 'invoke' });
  for (const [name, value] of [['Server address', origin], ['Account', user], ['Password', password]]) {
    await act(name, { action: 'set_value', value });
  }
  await press('Sign in');
  const remoteAllowed = () => JSON.parse(adb('shell', 'run-as', app, 'cat', 'files/host/host.json')).remote_access;
  await orSay(until(async () => (await screen()).all.some((e) => e.name === 'Allow remote access'), 'the access question', 60));
  assert.equal(remoteAllowed(), false, 'signing in alone must not allow remote access');
  await press('Allow remote access');
  await orSay(until(remoteAllowed, 'the phone to save remote access approval', 30));
  const itself = (test) => (d) => d.form === 'phone' && d.id !== found.id && test(d);
  const own = await orSay(page.device(itself((d) => d.online), 'the phone signed in by its app', 60));
  await page.setSwitch(own, { level: 'full' });
  // With remote access on, programs can run. Screen access still needs separate permission.
  await until(async () => (await deskway('run', own.id, 'id')).code === 0, 'a program run by the phone\'s own host', 60);
  await refused('denied', 'call', own.id, 'windows');
  // The phone's files open once its person allows them in Android's settings: read, written over, moved and deleted there.
  const file = (tool, args) => ['call', own.id, tool, JSON.stringify(args)];
  await refused('denied', ...file('fs_list', { path: '/sdcard' }));
  adb('shell', `appops set --uid ${app} MANAGE_EXTERNAL_STORAGE allow`);
  await until(async () => (await deskway(...file('fs_list', { path: '/sdcard' }))).text.includes('Download'), 'the phone\'s files', 60);
  assert.equal((await works('call', own.id, 'device_info')).files, '/storage/emulated/0');
  const folder = '/sdcard/Download/deskway-test', [note, moved] = ['note.txt', 'moved.txt'].map((name) => `${folder}/${name}`);
  r.undo(() => adb('shell', `rm -rf ${folder}`));
  for (const text of ['first', 'second']) await works(...file('fs_write', { path: note, text }));
  await works(...file('fs_move', { from: note, to: moved }));
  assert.equal((await works(...file('fs_read', { path: moved }))).text, 'second');
  assert.equal(adb('shell', `cat ${moved}`).toString(), 'second', 'where the phone\'s other apps find it');
  await works(...file('fs_delete', { path: folder, recursive: true }));
  await press('Stop');
  await page.device(itself((d) => !d.online), 'the phone stopped from its app', 60);
  await press('Start');
  await page.device(itself((d) => d.online), 'the phone started again from its app', 60);

  assert.ok((await works('call', phone.id, 'logs', '{"lines":50}')).lines.length);
  await works('screenshot', phone.id, picture);
  const files = await works('call', phone.id, 'fs_list', '{"path":"/sdcard"}');
  assert.ok(JSON.stringify(files).includes('Download'), 'the phone\'s own files, not the computer\'s');
  await refused('unsupported', 'call', phone.id, 'proc_start', '{}');

  // What was done is on the record of the device it was done on, and the computer's own does not tell of it.
  const tools = (calls) => new Set(calls.map((call) => call.tool));
  const done = tools(await page.record(phone));
  assert.ok(done.has('app_install'), [...done].join(' '));
  const computerDid = tools((await works('call', computer.id, 'audit_read', '{"limit":200}')).calls);
  assert.ok(computerDid.has('fs_write') && !computerDid.has('app_install'), [...computerDid].join(' '));

  // Both programs start again: the device is known, still on and as open as it was.
  await host.stop();
  await server.stop();
  server = await r.runServer();
  host = r.runHost();
  page = await browser(t, { backend: r.backend, account: readJSON(r.config).enrollment.account, keys });
  phone = await page.device((d) => d.id === found.id && d.online && d.tools?.length, 'the same phone after a restart', 120);
  await until(async () => (await deskway('call', phone.id, 'device_info')).code === 0, 'the phone answering after the restart', 60);

  // Taken back, an earlier switch does not open it again; turned off, it is gone from the account's devices.
  await works('call', phone.id, 'app_uninstall', JSON.stringify({ app }));
  await page.setSwitch(phone, { browser: false });
  await until(async () => (await deskway('screenshot', phone.id, picture)).error === 'ai_off', 'the phone closed to AI clients', 30);
  assert.notEqual(await page.sendSwitch(phone.id, view), 204, 'a switch used before');
  const off = await page.request('DELETE', '/api/devices/' + phone.id, { switch: await page.signSwitch(phone, { browser: false }) });
  assert.equal(off.status, 204);
  assert.equal(await listed(phone.id), undefined);
  // The computer takes in the change first, and asks a call that comes meanwhile to come again (sync_pending).
  await until(async () => (await deskway('run', computer.id, 'echo still here')).code === 0, 'the computer still open', 30);
});
