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
  // Every card has the same place for a screen. An upright picture is drawn inside it, and the words stand on it.
  const places = await page.eval(`(async () => {
    const { state } = await import('/js/frames/app/state.js');
    const canvas = Object.assign(document.createElement('canvas'), { width: 108, height: 240 }), ink = canvas.getContext('2d');
    ink.fillStyle = 'teal';
    ink.fillRect(0, 0, 108, 240);
    state.thumbs.pixel = canvas.toDataURL();
    state.devices.find(d => d.id === 'pixel').controller = { name: 'Laptop' };
    await (await import('/js/pages/list.js')).renderList();
    const box = (el) => { const { x, width, height } = el.getBoundingClientRect(); return [x, width, height].map(Math.round); };
    const place = (c) => c.querySelector('.thumb-inner');
    const [computer, phone] = document.querySelectorAll('.card'), line = phone.querySelector('.thumb-line'), img = phone.querySelector('img');
    return { computer: box(place(computer)).slice(1), phone: box(place(phone)).slice(1), across: [box(place(phone)).slice(0, 2), box(line).slice(0, 2)],
      colours: [computer, phone].map(c => getComputedStyle(place(c)).backgroundColor), img: [box(img).slice(1), getComputedStyle(img).objectFit] };
  })()`);
  assert.deepEqual(places.phone, places.computer, 'one place on every card');
  assert.deepEqual(places.img, [places.phone, 'contain']);
  assert.deepEqual(places.across[1], places.across[0], 'who controls it, along the whole place');
  assert.equal(places.colours[0], places.colours[1]);
  await capture(page, 'cards-phone');
  await showDevices(page, [workstation, pixel, tablet]);

  await openPage(page, 'devices', 'renderDevices');
  await page.until(present('[data-section=handhelds] .list-row'), 'phones and tablets');
  const rows = "[...document.querySelectorAll('[data-section=handhelds] .list-row')]";
  assert.deepEqual(await page.eval(`${rows}.map(row => [row.querySelector('.list-name').textContent, row.querySelector('.list-sub').textContent, !!row.querySelector('[data-turn-on]')])`), [
    ['Pixel 8', words('status.idle') + ' · ' + words('device.via', { name: 'Workstation' }), false],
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

test('AI control is one choice among four, asked about when it lets AI do more', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900, false);
  await load({ lang: 'en', touch: false });
  const old = { ...workstation, id: 'old', host: 'old', name: 'Old laptop', online: false, version: PROTOCOL_VERSION - 1 };
  await showDevices(page, [workstation, pixel, old]);
  await openPage(page, 'devices', 'renderDevices');
  await page.until(present('[data-ai-level=work]'), 'the choice beside the name');
  const says = (id) => page.eval(`document.querySelector('[data-ai-level=${id}]').textContent`);
  const named = (level) => words('access.aiIs', { level: words(`access.level.${level}`) });
  assert.deepEqual([await says('work'), await says('pixel')], [named('off'), named('view')]);
  assert.equal(await page.eval("document.querySelector('[data-page-focus=computer-old] .list-sub').textContent"), words('update.required'),
    'a computer the server refuses as too old says so, not that it is offline');
  const open = async (id) => {
    await activate(page, `[data-ai-level=${id}]`);
    await page.until(present('.menu:popover-open [role=menuitemradio]'), 'the choices');
    return page.eval("[...document.querySelectorAll('.menu:popover-open [role=menuitemradio]')].map(i => [i.dataset.level, i.querySelector('.menu-item-sub')?.textContent, i.getAttribute('aria-checked')])");
  };
  const sub = (level) => words(`access.level.${level}Sub`);
  assert.deepEqual(await open('work'), [['off', null, 'true'], ['view', sub('view'), 'false'],
    ['basic', words('access.level.basicSubComputer'), 'false'], ['full', words('access.level.fullSubAdmin'), 'false']]);
  await capture(page, 'access-choice');
  // Full on a computer includes administrator rights, and says so before it is given.
  await activate(page, '.menu:popover-open [data-level=full]');
  await page.until(present('#dialog-root .dialog-actions .primary'), 'the question before AI');
  assert.equal(await page.eval("document.querySelector('#dialog-root .dialog p').textContent"),
    words('devices.adminOnText') + ' ' + words('access.aiData'));
  await activate(page, '#dialog-root .dialog-actions .btn:not(.primary)');
  assert.deepEqual(await page.eval("requests.filter(([method]) => method !== 'GET')"), []);
  assert.equal(await says('work'), named('off'));
  // Less is not asked about, and shows only once the device has it.
  assert.deepEqual(await open('pixel'), [['off', null, 'false'], ['view', sub('view'), 'true'], ['basic', sub('basic'), 'false'], ['full', sub('full'), 'false']],
    'no administrator rights on a phone');
  await activate(page, '.menu:popover-open [data-level=basic]');
  await page.until(present('#dialog-root .dialog-actions .primary'), 'confirm higher phone access');
  assert.equal(await page.eval("document.querySelector('#dialog-root .dialog p').textContent"),
    words('access.aiOnText') + ' ' + words('access.aiData'));
  await activate(page, '#dialog-root .dialog-actions .btn:not(.primary)');
  await open('pixel');
  await activate(page, '.menu:popover-open [data-level=off]');
  await page.until(`document.querySelector('#dialog-root .dialog h2')?.textContent === ${lit(words('devices.notChanged'))}`, 'not changed');
  assert.equal(await says('pixel'), named('view'));
  await activate(page, '#dialog-root .dialog-actions .btn');
  // Something else changing redraws the page, and leaves the focus on the same control of the row.
  for (const control of ['.entry-open', '[data-ai-level]']) {
    assert.ok(await page.eval(`(async () => {
      const { state } = await import('/js/frames/app/state.js'), { renderDevices } = await import('/js/pages/devices.js');
      const find = () => document.querySelector('[data-page-focus=computer-work] ${control}'), before = find();
      before.focus();
      state.me.display += '.';
      await renderDevices();
      return find() !== before && document.activeElement === find();
    })()`), control);
  }
  // The rest of the row opens the device's page, where the same choice stands with browser access.
  await activate(page, '[data-page-focus=computer-work] .entry-open');
  assert.deepEqual(await page.eval("import('/js/frames/app/state.js').then(({ state }) => [state.view, state.deviceId])"), ['detail', 'work']);
  await openPage(page, 'detail', 'renderDetail', 'work');
  assert.equal(await says('work'), words('access.level.off'));
  assert.equal(await page.eval("document.querySelector('[data-access-browser=work]').getAttribute('aria-checked')"), 'true',
    'a computer lets browsers in until its switch says otherwise');
  // Closed by either switch, it shows why in place of its last picture, and offers no way in.
  for (const [closed, why] of [[{ ai: { state: 'off', browser: false } }, 'session.browserOff'], [{ remote_off: true }, 'session.remoteOff']]) {
    await page.eval(`import('/js/frames/app/state.js').then(({ state }) => { state.thumbs.work = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; })`);
    await showDevices(page, [{ ...workstation, ...closed }, pixel]);
    await openPage(page, 'detail', 'renderDetail', 'work');
    assert.deepEqual(await page.eval(`[document.querySelector('.preview .thumb-inner').textContent, !!document.querySelector('.preview img, button.preview'),
      [...document.querySelectorAll('.computer-actions .btn')].every((button) => button.disabled)]`), [words(why), false, true]);
  }
  assert.deepEqual(page.errors, []);
});

test('a phone\'s page links it to another entry and goes to that entry by the link mark', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 900, false);
  await load({ lang: 'en', touch: false });
  const usage = { used: 2 ** 32, total: 2 ** 33 };
  const own = { ...pixel, id: 'own', host: 'own', name: 'Pixel 8 (Deskway)', access: 'native', ai: undefined,
    caps: [CAPS.DESK, CAPS.WORKSPACE, CAPS.VITALS], vitals: { memory: usage, disks: [{ name: '/', system: true, ...usage }] } };
  await showDevices(page, [workstation, pixel, own]);
  await openPage(page, 'detail', 'renderDetail', 'pixel');
  await page.until(present('[data-device-link=pixel]'), 'the link setting');
  assert.equal(await page.eval("document.querySelector('[data-device-link=pixel]').textContent"), words('device.notLinked'));
  assert.equal(await page.eval("!!document.querySelector('[data-page=detail] .computer-actions')"), false, 'no terminals or files on a phone the computer reaches');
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
  await openPage(page, 'detail', 'renderDetail', 'own');
  await page.until("document.querySelectorAll('[data-page=detail] .computer-actions button:enabled').length === 2", 'terminals and files on one that runs Deskway itself');
  await capture(page, 'own-phone-detail');
  assert.equal(await page.eval("document.querySelectorAll('[data-page=detail] .vitals .gauge').length"), 2, 'memory and storage: Android does not tell the CPU load');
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

test('the screen wall gives the phone a place like the others and its desktop has its own keys', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 850, false, 1);
  await loadTerminalTool('en', { portrait: false, example: 'phone' });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await click(page, await centre(page, '.tool-switch [data-tool=desktop]'));
  await page.until(visible('.pane.focused .screen-wall [data-computer=pixel] .card'), 'the phone on the wall');
  assert.equal(await page.eval("document.querySelectorAll('[data-computer=found]').length"), 0, 'one nobody turned on is no part of the workspace');
  assert.equal(await page.eval(`new Set(Array.from(document.querySelectorAll('.screen-wall .thumb-inner'), (el) => {
    const { width, height } = el.getBoundingClientRect(); return Math.round(width) + 'x' + Math.round(height);
  })).size`), 1, 'one place for every screen');
  await capture(page, 'wall-phone');
  await activate(page, '.screen-wall [data-computer=pixel] .card-open');
  const keys = "[...document.querySelectorAll('.pane.focused .toolbar [data-phone-key]')]";
  await page.until(`${keys}.filter(key => key.getClientRects().length).length === 3`, 'Back, Home and Recents');
  assert.deepEqual(await page.eval(`${keys}.map(key => key.dataset.phoneKey)`), ['BrowserBack', 'BrowserHome', 'LaunchApp1']);
  // A phone is tapped where the finger is, until the person chooses otherwise for phones.
  assert.match(await page.eval("document.querySelector('.pane.focused .toolbar .seg').dataset.tip"), new RegExp(words('tb.direct')));
  await capture(page, 'desktop-phone');
  // Its clipboard follows its computer's switch, and it takes no files. A desktop just shown may close its panels once more.
  await page.until(`import('/js/frames/app/state.js').then(({ liveDesktop }) => {
    if (${visible('.panel.clip')}) return true;
    liveDesktop().clip.ui.button.click();
    return false;
  })`, 'the clipboard');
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
