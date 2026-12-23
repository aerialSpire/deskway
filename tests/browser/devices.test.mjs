// Phones, tablets, emulators and simulators beside the computers (docs/design.md): where they show, turning one on,
// its access settings, linking two entries of one device, its desktop's own keys, and named workspace layouts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click } from '../browser-input.mjs';
import { centre, lit, words } from '../e2e/harness.mjs';
import { activate, capture, fromAccountMenu, launch, namedLayouts, present, settle, visible } from './harness.mjs';
import { CAPS, PROTOCOL_VERSION } from '../../web/static/js/core/proto.js';

const upright = [{ id: '0', x: 0, y: 0, w: 1080, h: 2400, primary: true }];
const base = { online: true, version: PROTOCOL_VERSION, tools: ['screenshot', 'audit_read'] };
const workstation = { ...base, id: 'work', host: 'work', name: 'Workstation', os: 'windows', form: 'computer', access: 'native', app: '0.3.0',
  caps: [CAPS.WORKSPACE, CAPS.DESK], displays: [{ id: '1', x: 0, y: 0, w: 2560, h: 1600, primary: true }] };
const pixel = { ...base, id: 'pixel', host: 'work', name: 'Pixel 8', os: 'android', form: 'phone', access: 'adb', enabled: true,
  caps: [CAPS.DESK], displays: upright, ai: { state: 'on', level: 'view', browser: true, admin: false, ts: 1, sessions: [] } };
// Found by the computer and not turned on: no caps, tools or displays until it is.
const tablet = { id: 'tab', host: 'work', name: 'iPad Air', os: 'ipados', form: 'tablet', access: 'wda', online: false, problem: 'unauthorized', version: PROTOCOL_VERSION };

// The pages' fixture with the account's device list as the server sends it, and the requests the pages make.
async function showDevices(page, devices) {
  await page.eval(`(async () => {
    const { state, setDevices } = await import('/js/frames/app/state.js');
    state.me = { display: 'Lin', user: 'lin' };
    setDevices(${lit(devices)});
    window.requests ??= [];
    window.fetch = async (path, { method = 'GET', body } = {}) => {
      requests.push([method, path, body ? JSON.parse(body) : undefined]);
      return method === 'GET' && path === '/api/devices' ? Response.json([]) : new Response(null, { status: 204 });
    };
  })()`);
}
const openPage = (page, view, render, id) => page.eval(`(async () => {
  const { state } = await import('/js/frames/app/state.js');
  state.view = ${lit(view)};
  state.deviceId = ${lit(id ?? null)};
  await (await import('/js/pages/${view}.js'))[${lit(render)}]();
})()`);

test('a phone shows beside its computer, one found is turned on in My devices alone', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900, false);
  await load({ lang: 'en', touch: false });
  await showDevices(page, [workstation, pixel, tablet]);
  await openPage(page, 'list', 'renderList');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.card .card-open')].map(b => b.textContent)"), ['Workstation', 'Pixel 8'],
    'only the devices turned on');
  const card = "[...document.querySelectorAll('.card')].find(c => c.querySelector('.card-open').textContent === 'Pixel 8')";
  assert.equal(await page.eval(`${card}.querySelector('.computer-status .ver').textContent`), words('device.via', { name: 'Workstation' }));
  assert.equal(await page.eval(`(() => { const r = ${card}.querySelector('.thumb-inner').getBoundingClientRect(); return r.height > r.width; })()`), true,
    'its picture stands upright');

  await openPage(page, 'devices', 'renderDevices');
  await page.until(present('[data-section=handhelds] .list-row'), 'phones and tablets');
  const rows = "[...document.querySelectorAll('[data-section=handhelds] .list-row')]";
  assert.deepEqual(await page.eval(`${rows}.map(row => [row.querySelector('.name').textContent, row.querySelector('.list-sub').textContent, !!row.querySelector('[data-turn-on]')])`), [
    ['Pixel 8', words('devices.aiTag') + words('status.idle') + ' · ' + words('device.via', { name: 'Workstation' }), false],
    ['iPad Air', words('status.permissions') + ' · ' + words('device.via', { name: 'Workstation' }), true],
  ]);
  await capture(page, 'devices-handhelds');
  await page.eval('window.serverFetch = fetch; window.fetch = async () => new Response(null, { status: 403 })');
  await activate(page, '[data-turn-on=tab]');
  await page.until(`document.body.textContent.includes(${lit(words('devices.limit', { name: 'Workstation' }))})`, 'the limit is named');
  await page.eval('window.fetch = serverFetch');
  await activate(page, '[data-turn-on=tab]');
  await page.until("requests.some(([method, path]) => method === 'PUT' && path === '/api/devices/tab')", 'turned on');
  // The server lists it turned on: it joins the devices the pages and the workspace show.
  await showDevices(page, [workstation, pixel, { ...tablet, enabled: true, online: true, problem: undefined, caps: [CAPS.DESK], displays: upright }]);
  await openPage(page, 'devices', 'renderDevices');
  await page.until(`!document.querySelector('[data-turn-on]') && ${rows}.length === 2`, 'a row like the phone\'s');
  await openPage(page, 'list', 'renderList');
  assert.equal(await page.eval("document.querySelectorAll('.card').length"), 3);
  assert.deepEqual(page.errors, []);
});

test('the access card offers three levels, administrator rights to computers only, and asks before AI', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900, false);
  await load({ lang: 'en', touch: false });
  await showDevices(page, [workstation, pixel]);
  await openPage(page, 'devices', 'renderDevices');
  await page.until(present('[data-section=permissions] [data-ai-level]'), 'the access settings');
  const card = (id) => `document.querySelector('[data-section=permissions] [data-computer=${id}]')`;
  const switches = (id) => page.eval(`[...${card(id)}.querySelectorAll('[role=switch]')].map(s => [Object.keys(s.dataset)[0], s.getAttribute('aria-checked'), s.disabled])`);
  assert.deepEqual(await switches('work'), [['accessBrowser', 'true', false], ['ai', 'false', false], ['aiAdmin', 'false', true]],
    'a computer lets browsers in until its switch says otherwise');
  assert.deepEqual(await switches('pixel'), [['accessBrowser', 'true', false], ['ai', 'true', false]], 'no administrator rights on a phone');
  assert.equal(await page.eval(`${card('pixel')}.querySelector('[data-ai-level]').textContent`), words('access.level.view'));
  assert.equal(await page.eval(`${card('work')}.querySelector('[data-ai-level]').closest('.setting-row').querySelector('.sub').textContent`),
    words('access.levelSubComputer'));
  // Chosen while AI is on, it is signed, and shows only once the device has it.
  await activate(page, '[data-ai-level=pixel]');
  await page.until(present('.menu:popover-open [role=menuitemradio]'), 'the levels');
  assert.ok(await page.clickText('.menu:popover-open [role=menuitemradio]', words('access.level.full'), { exact: true }));
  await page.until(`document.querySelector('#dialog-root .dialog h2')?.textContent === ${lit(words('devices.notChanged'))}`, 'not changed');
  assert.equal(await page.eval("document.querySelector('[data-ai-level=pixel]').textContent"), words('access.level.view'));
  await activate(page, '#dialog-root .dialog-actions .btn');
  // Chosen while AI is off, the level is the one AI will be turned on at: nothing is signed yet.
  await activate(page, '[data-ai-level=work]');
  await page.until(present('.menu:popover-open [role=menuitemradio]'), 'the levels');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.menu:popover-open [role=menuitemradio]')].map(i => [i.textContent, i.getAttribute('aria-checked')])"),
    [[words('access.level.view'), 'false'], [words('access.level.basic'), 'true'], [words('access.level.full'), 'false']]);
  assert.ok(await page.clickText('.menu:popover-open [role=menuitemradio]', words('access.level.full'), { exact: true }));
  assert.equal(await page.eval("document.querySelector('[data-ai-level=work]').textContent"), words('access.level.full'));
  assert.deepEqual(await page.eval("requests.filter(([method]) => method !== 'GET')"), []);
  await activate(page, '[data-ai=work]');
  await page.until(present('#dialog-root .dialog-actions .primary'), 'the question before AI');
  assert.equal(await page.eval("document.querySelector('#dialog-root .dialog p').textContent"), words('access.aiOnText'));
  await capture(page, 'access-card');
  await activate(page, '#dialog-root .dialog-actions .btn:not(.primary)');
  assert.deepEqual(page.errors, []);
});

test('a phone\'s page links it to another entry and goes to that entry by the link mark', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900, false);
  await load({ lang: 'en', touch: false });
  const own = { ...pixel, id: 'own', host: 'own', name: 'Pixel 8 (Deskway)', access: 'native', ai: undefined };
  await showDevices(page, [workstation, pixel, own]);
  await openPage(page, 'detail', 'renderDetail', 'pixel');
  await page.until(present('[data-device-link=pixel]'), 'the link setting');
  assert.equal(await page.eval("document.querySelector('[data-device-link=pixel]').textContent"), words('device.notLinked'));
  assert.equal(await page.eval("!!document.querySelector('[data-page=detail] .computer-actions')"), false, 'no terminals or files on a phone');
  await activate(page, '[data-device-link=pixel]');
  assert.ok(await page.clickText('.menu:popover-open .menu-item', 'Pixel 8 (Deskway)', { exact: true }));
  const last = () => page.eval("requests.findLast(([method]) => method !== 'GET')");
  await page.until("requests.some(([method]) => method === 'PUT')", 'linked');
  assert.deepEqual(await last(), ['PUT', '/api/devices/pixel/link', { other: 'own', auto: false }]);
  // Each choice names the preferred entry in the path, whichever page it is made on.
  const choose = async (preferred, auto, label) => {
    await showDevices(page, [workstation, { ...pixel, link: { device: 'own', preferred, auto } }, { ...own, link: { device: 'pixel', preferred: !preferred, auto } }]);
    await openPage(page, 'detail', 'renderDetail', 'pixel');
    if (!label) return undefined;
    await page.eval('requests.length = 0');
    await activate(page, '[data-device-link=pixel]');
    await page.until(present('.menu:popover-open [role=menuitemcheckbox]'), 'which entry comes first');
    if (label === 'device.standsIn' && !preferred) await capture(page, 'device-link-menu');
    assert.ok(await page.clickText('.menu:popover-open [role=menuitemcheckbox]', words(label), { exact: true }));
    await page.until("requests.some(([method]) => method === 'PUT')", label);
    return last();
  };
  assert.deepEqual(await choose(true, false, 'device.standsIn'), ['PUT', '/api/devices/pixel/link', { other: 'own', auto: true }]);
  assert.deepEqual(await choose(false, true, 'device.standsIn'), ['PUT', '/api/devices/own/link', { other: 'pixel', auto: false }]);
  assert.deepEqual(await choose(false, true, 'device.preferred'), ['PUT', '/api/devices/pixel/link', { other: 'own', auto: true }]);
  assert.deepEqual(await choose(true, true, 'device.preferred'), ['PUT', '/api/devices/own/link', { other: 'pixel', auto: true }]);
  await choose(true, false);
  const mark = `[data-page=detail] .heading-beside [aria-label=${lit(words('device.linkedTo', { name: 'Pixel 8 (Deskway)' }))}]`;
  await page.until(present(mark), 'the link mark');
  await capture(page, 'phone-detail');
  await activate(page, mark);
  assert.equal(await page.eval("import('/js/frames/app/state.js').then(({ state }) => state.deviceId)"), 'own');
  assert.deepEqual(page.errors, []);
});

test('a computer that finds devices offers which kinds turn on by themselves', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900, false);
  await load({ lang: 'en', touch: false });
  await showDevices(page, [workstation]);
  await openPage(page, 'detail', 'renderDetail', 'work');
  assert.equal(await page.eval(present('[data-auto-enable]')), false, 'nothing found, nothing to choose');
  await showDevices(page, [{ ...workstation, auto_enable: ['tablet'] }, tablet]);
  await openPage(page, 'detail', 'renderDetail', 'work');
  assert.equal(await page.eval("document.querySelector('[data-auto-enable=work]').textContent"), words('device.form.tablet'));
  await activate(page, '[data-auto-enable=work]');
  await page.until(present('.menu:popover-open [role=menuitemcheckbox]'), 'the kinds');
  await capture(page, 'auto-enable-menu');
  assert.ok(await page.clickText('.menu:popover-open [role=menuitemcheckbox]', words('device.form.phone'), { exact: true }));
  await page.until("requests.some(([method]) => method === 'PUT')", 'chosen');
  assert.deepEqual(await page.eval("requests.find(([method]) => method === 'PUT')"), ['PUT', '/api/devices/work/auto-enable', { forms: ['tablet', 'phone'] }]);
  assert.deepEqual(page.errors, []);
});

test('an offline phone offers its other entry, or goes to it by itself when the link says so', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 850, false, 1);
  await loadTerminalTool('en', { portrait: false, example: 'phone' });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  // The phone goes offline; its other entry, another device of the fixture, stays.
  const goOffline = (auto) => page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices, renderFromServer }) => {
    setDevices(state.devices.map(d => d.id === 'pixel' ? { ...d, online: false, link: { device: 'first', preferred: true, auto: ${auto} } } : d));
    renderFromServer();
  })`);
  const open = () => page.eval("import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'desktop', computer: 'pixel' }))");
  const desktops = `Object.values(JSON.parse(localStorage.getItem('deskway.terminals.phone-fixture')).workspace.views).map(view => view.computer).join()`;
  const name = await page.eval("import('/js/frames/app/state.js').then(({ state }) => state.devices.find(d => d.id === 'first').name)");
  await open();
  await page.until("[...document.querySelectorAll('.pane.focused .toolbar [data-phone-key]')].some(key => key.getClientRects().length)", 'the phone');
  await goOffline(false);
  await page.until(`document.querySelector('.pane.focused .empty[data-over] h2')?.textContent === ${lit(words('session.deviceOffline'))}`, 'the phone is offline');
  await capture(page, 'phone-offline-linked');
  assert.ok(await page.clickText('.pane.focused .empty[data-over] button', words('device.useOther', { name }), { exact: true }));
  await page.until(`${desktops} === 'first'`, 'the other entry in the pane\'s place');
  await goOffline(true);
  await open();
  await page.until(`document.querySelector('.toast')?.textContent === ${lit(words('device.switched', { from: 'Pixel 8', to: name }))}`, 'said once');
  await page.until(`${desktops} === 'first'`, 'nothing stays with the offline phone');
  assert.deepEqual(page.errors, []);
});

test('the screen wall shows the phone upright and its desktop has its own keys', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 850, false, 1);
  await loadTerminalTool('en', { portrait: false, example: 'phone' });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await click(page, await centre(page, '.tool-switch [data-tool=desktop]'));
  await page.until(visible('.pane.focused .screen-wall [data-computer=pixel] .card'), 'the phone on the wall');
  assert.equal(await page.eval("document.querySelectorAll('[data-computer=found]').length"), 0, 'one nobody turned on is no part of the workspace');
  assert.equal(await page.eval(`(() => { const r = document.querySelector('.screen-wall [data-computer=pixel] .thumb-inner').getBoundingClientRect();
    return r.height > r.width; })()`), true, 'upright');
  await capture(page, 'wall-phone');
  await activate(page, '.screen-wall [data-computer=pixel] .card-open');
  const keys = "[...document.querySelectorAll('.pane.focused .toolbar [data-phone-key]')]";
  await page.until(`${keys}.filter(key => key.getClientRects().length).length === 3`, 'Back, Home and Recents');
  assert.deepEqual(await page.eval(`${keys}.map(key => key.dataset.phoneKey)`), ['BrowserBack', 'BrowserHome', 'LaunchApp1']);
  // A phone is tapped where the finger is, until the person chooses otherwise for phones.
  assert.match(await page.eval("document.querySelector('.pane.focused .toolbar .seg').dataset.tip"), new RegExp(words('tb.direct')));
  await capture(page, 'desktop-phone');
  // Its clipboard follows its computer's switch, and it takes no files.
  await page.eval("import('/js/frames/app/state.js').then(({ liveDesktop }) => liveDesktop().clip.ui.button.click())");
  await page.until(visible('.panel.clip'), 'the clipboard');
  assert.equal(await page.eval("document.querySelector('.panel.clip').textContent"), words('clip.offOnComputer'));
  await settle(page);
  await capture(page, 'phone-clipboard');
  await page.eval("import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'desktop', computer: 'first' }))");
  await page.until(`!${keys}.some(key => key.getClientRects().length) && document.querySelector('.pane.focused .toolbar')`, 'a computer has none');
  assert.deepEqual(page.errors, []);
});

test('named layouts save, switch and restore an offline computer\'s desktop as its vacancy', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 850, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  const { save, use } = namedLayouts(page);
  await save('Terminals');
  await page.eval("import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'desktop', computer: 'offline' }))");
  const vacancy = `.pane.resource-pane .empty[data-over] h2`;
  await page.until(`document.querySelector(${lit(vacancy)})?.textContent === ${lit(words('session.offlineTitle'))}`, 'the offline desktop');
  await save('Backup');
  await fromAccountMenu(page, words('layouts.title'));
  await page.until(present('#dialog-root [data-layout-name=Backup]'), 'both layouts');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('#dialog-root [data-layout-name]')].map(row => row.dataset.layoutName)"), ['Terminals', 'Backup']);
  await capture(page, 'layouts-dialog');
  await activate(page, '#dialog-root .dialog-actions .btn:not(.primary)');
  await use('Terminals');
  await page.until(`!document.querySelector('.pane.resource-pane') && document.querySelector('.pane .xterm')`, 'the terminals alone');
  await use('Backup');
  await page.until(`document.querySelector(${lit(vacancy)})?.textContent === ${lit(words('session.offlineTitle'))}`, 'the vacancy again');
  // Restored, the offline computer's pane waits for it: no other computer takes its place, and nothing is asked of it.
  assert.equal(await page.eval("controllerShell.events.some(([id]) => id === 'offline')"), false);
  const saved = await page.eval("JSON.parse(localStorage.getItem('deskway.terminals.fixture')).workspace.views");
  assert.deepEqual(Object.values(saved).map(({ tool, computer }) => [tool, computer]), [['desktop', 'offline']]);
  assert.deepEqual(page.errors, []);
});
