// An Android device a host reaches over ADB, end to end: found and turned on, let in by signed
// switches, and an app taken from the machine it was built on to that device by an AI client.
// It needs one device ready on the ADB server, DESKWAY_TEST_ADB_SERIAL naming it when there are
// several, and in DESKWAY_TEST_APK an app to install there, whose id and visible text are
// DESKWAY_TEST_APK_ID and DESKWAY_TEST_APK_TEXT; the app is removed again.
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { browser, readJSON, rig, until, user } from './harness.mjs';

const password = 'device process test 31';
const { DESKWAY_TEST_APK: apk, DESKWAY_TEST_APK_ID: app, DESKWAY_TEST_APK_TEXT: text } = process.env;

test('a phone is turned on, let in, given an app and taken back', { timeout: 600000 }, async (t) => {
  assert.ok(apk && app && text, 'Set DESKWAY_TEST_APK, DESKWAY_TEST_APK_ID and DESKWAY_TEST_APK_TEXT');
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
  const deskway = async (...args) => {
    const run = r.start('CLI', args, env);
    run.proc.stdin.end();
    const code = await run.closed;
    const { structuredContent, content } = args[0] === 'login' || args[0] === 'logout' ? {} : JSON.parse(run.out || '{}');
    return { code, content, text: run.out + run.log, error: structuredContent?.error,
      // A list comes as text alone.
      get value() { return structuredContent ?? JSON.parse(content[0].text); } };
  };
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
  await works('open', phone.id, app);
  await until(async () => {
    const [window] = JSON.parse((await deskway('call', phone.id, 'windows')).content[0].text);
    const tree = await deskway('call', phone.id, 'ui_tree', JSON.stringify({ window: window.id }));
    return tree.code === 0 && JSON.stringify(tree.value).includes(text);
  }, "the app's own text among the phone's elements", 60);
  assert.ok((await works('call', phone.id, 'logs', '{"lines":50}')).lines.length);
  await works('screenshot', phone.id, picture);
  const files = await works('call', phone.id, 'fs_list', '{"path":"/sdcard"}');
  assert.ok(JSON.stringify(files).includes('Download'), 'the phone\'s own files, not the computer\'s');
  await refused('unsupported', 'call', phone.id, 'proc_start', '{}');

  // What was done is on the record of the device it was done on, and the computer's own does not tell of it.
  const tools = (calls) => new Set(calls.map((call) => call.tool));
  const done = tools(await page.record(phone));
  assert.ok(done.has('app_install'), [...done].join(' '));
  const own = tools((await works('call', computer.id, 'audit_read', '{"limit":200}')).calls);
  assert.ok(own.has('fs_write') && !own.has('app_install'), [...own].join(' '));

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
