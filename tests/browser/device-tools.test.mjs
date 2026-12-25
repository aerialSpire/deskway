// A device's own tools (docs/design.md): the panel beside a phone's screen, the same tools as views of the workspace, a
// layout that mixes devices, where an AI client acts, and the menu of the AI clients at work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drag, pointer, waitFor } from '../browser-input.mjs';
import { centre, LANGS, lit, words } from '../e2e/harness.mjs';
import { activate, capture, launch, namedLayouts, present, settle, visible } from './harness.mjs';

const open = (page, tool, computer) => page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: ${lit(tool)}, computer: ${lit(computer)} }))`);
const asked = (page, id, op) => page.eval(`controllerShell.events.filter(([id, { t, op }]) => id === ${lit(id)} && t === 'ask' && op.op === ${lit(op)}).map(([, { op }]) => op)`);
const texts = (page, selector) => page.eval(`[...document.querySelectorAll(${lit(selector)})].filter((el) => el.getClientRects().length).map((el) => el.textContent)`);
const box = (page, selector) => page.eval(`(() => { const { left, top, width, height } = document.querySelector(${lit(selector)}).getBoundingClientRect(); return { left, top, width, height }; })()`);
const near = (a, b, message) => { for (const side of Object.keys(b)) assert.ok(Math.abs(a[side] - b[side]) < 2, `${message}: ${side} ${a[side]} for ${b[side]}`); };

// The device's picture: a still of its screen's shape.
const picture = (page, w, h, within = '') => page.eval(`(() => {
  const canvas = Object.assign(document.createElement('canvas'), { width: ${w / 2}, height: ${h / 2} }), c = canvas.getContext('2d');
  c.fillStyle = '#dfe7ea'; c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#fff'; for (let y = 60; y < canvas.height; y += 110) c.fillRect(20, y, canvas.width - 40, 90);
  const video = document.querySelector(${lit(within + ' .stage video')});
  video.srcObject = canvas.captureStream(5);
  setInterval(() => c.fillRect(0, 0, 1, 1), 200);
  return new Promise((resolve) => { video.addEventListener('resize', () => resolve(true), { once: true }); });
})()`);

async function phonePanel(t, { portrait = false, lang = 'en', computer = 'pixel' } = {}) {
  const tab = await launch(t), { page } = tab;
  await page.metrics(portrait ? 390 : 1280, portrait ? 844 : 850, portrait, 1);
  await tab.loadTerminalTool(lang, { portrait, example: 'devices' });
  await page.until("!!document.querySelector('.terminal-tool')", 'the workspace');
  await open(page, 'desktop', computer);
  await page.until(visible('.session .device-panel-toggle'), 'the panel\'s button');
  await activate(page, '.device-panel-toggle');
  await page.until(visible('.device-panel [data-device-tool=apps] .list-row'), 'the apps');
  return tab;
}

test('the panel beside a phone lists its apps, elements, log and notifications and acts on them', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await phonePanel(t);
  await picture(page, 1080, 2400);
  const tab = (tool) => activate(page, `.device-panel [data-tab=${tool}]`);
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.device-panel [data-tab]')].map(b => [b.dataset.tab, b.getAttribute('aria-selected')])"),
    [['apps', 'true'], ['elements', 'false'], ['log', 'false'], ['notifications', 'false']]);
  const stage = await box(page, '.stage'), panel = await box(page, '.device-panel');
  assert.ok(stage.left + stage.width <= panel.left + 1, 'beside the picture, not over it');
  const toolbar = await box(page, '.toolbar');
  assert.ok(toolbar.left + toolbar.width <= panel.left + 1, 'and clear of the desktop\'s bar');

  // Apps: found, opened, quit and uninstalled after a question, each by its package.
  const names = () => texts(page, '.device-panel .list-name');
  assert.equal((await names()).length, 4);
  await page.eval("(() => { const f = document.querySelector('.device-panel [type=search]'); f.value = 'MAP'; f.dispatchEvent(new Event('input')); })()");
  assert.deepEqual(await names(), ['Maps']);
  await activate(page, '.device-panel [data-app=Maps] .entry-open');
  await activate(page, `.device-panel [data-app=Maps] [aria-label=${lit(words('inspect.quit'))}]`);
  await page.until(`document.querySelector('.toast')?.textContent.includes(${lit(words('inspect.stillRunning', { name: 'Maps' }))})`, 'it still runs');
  await activate(page, `.device-panel [data-app=Maps] [aria-label=${lit(words('inspect.uninstall'))}]`);
  assert.deepEqual(await asked(page, 'pixel', 'app_uninstall'), [], 'asked first');
  await activate(page, '#dialog-root .dialog-actions .primary');
  await page.until(`document.querySelector('.device-panel .empty p')?.textContent === ${lit(words('workspace.nothingFound'))}`, 'gone');
  for (const [op, want] of [['app_open', { op: 'app_open', name: 'com.example.maps' }], ['app_quit', { op: 'app_quit', name: 'com.example.maps' }], ['app_uninstall', { op: 'app_uninstall', app: 'com.example.maps' }]]) {
    assert.deepEqual(await asked(page, 'pixel', op), [want]);
  }

  // Elements: the chosen one is outlined on the picture where it is, and only while its tab shows.
  await tab('elements');
  await page.until(visible('.device-panel .element-row'), 'the tree');
  assert.equal(await page.eval("document.querySelectorAll('.screen-mark-area').length"), 0);
  assert.ok(await page.clickText('.element-row', 'Network and internet'));
  await page.until(present('.screen-mark-area.chosen'), 'outlined');
  const shown = await page.eval(`(() => { const v = document.querySelector('.stage video').getBoundingClientRect(), k = Math.min(v.width / 1080, v.height / 2400);
    return { left: v.left + (v.width - 1080 * k) / 2, top: v.top + (v.height - 2400 * k) / 2, k }; })()`);
  near(await box(page, '.screen-mark-area.chosen'), { left: shown.left, top: shown.top + 320 * shown.k, width: 1080 * shown.k, height: 200 * shown.k }, 'the outline');
  assert.deepEqual(await texts(page, '.element-actions .btn'), ['invoke', 'focus', 'select'].map((action) => words(`inspect.act.${action}`)));
  await activate(page, '[data-act=select]');
  await page.until(`document.querySelector('.toast')?.textContent.includes(${lit(words('audit.code.unsupported'))})`, 'why it was not done');
  await activate(page, '[data-act=invoke]');
  await page.until("controllerShell.events.filter(([, { op }]) => op?.op === 'ui_act').length === 2", 'pressed');
  assert.deepEqual((await asked(page, 'pixel', 'ui_act')).at(-1), { op: 'ui_act', window: 1, element: 'e5', action: 'invoke' });
  await tab('log');
  assert.equal(await page.eval("document.querySelectorAll('.screen-mark-area').length"), 0, 'gone with its view');

  // Log: followed to the newest line, held still while reading, then followed again.
  const lines = "document.querySelector('.device-panel .log-lines')";
  await page.until(`${lines}?.textContent.includes('poll 2')`, 'new lines');
  assert.equal(await page.eval(`${lines}.scrollHeight - ${lines}.scrollTop - ${lines}.clientHeight < 2`), true);
  await page.eval(`${lines}.scrollTop = 0`);
  await page.until(present(`.device-panel [aria-label=${lit(words('inspect.follow'))}]`), 'held');
  const held = await page.eval(`${lines}.textContent`);
  await page.eval('new Promise((resolve) => setTimeout(resolve, 2300))');
  assert.equal(await page.eval(`${lines}.textContent`), held);
  await activate(page, `.device-panel [aria-label=${lit(words('inspect.follow'))}]`);
  await page.until(`${lines}.textContent !== ${lit(held)}`, 'followed again');

  // Notifications: an answer goes through the one that takes it.
  await tab('notifications');
  await page.until(visible('.device-panel [data-device-tool=notifications] .list-row'), 'the notifications');
  assert.equal(await page.eval("document.querySelectorAll('.device-panel [data-device-tool=notifications] .list-row .btn').length"), 1);
  await activate(page, '.device-panel [data-device-tool=notifications] .list-row .btn');
  await page.until(visible('#dialog-root input'), 'an answer');
  await page.eval("(() => { const input = document.querySelector('#dialog-root input'); input.value = 'Five minutes'; input.form.requestSubmit(); })()");
  await page.until(`document.querySelector('[data-device-tool=notifications] .empty')?.getClientRects().length`, 'none left');
  assert.deepEqual((await asked(page, 'pixel', 'notifications')).filter(({ action }) => action === 'reply'), [{ op: 'notifications', action: 'reply', key: 'n1', text: 'Five minutes' }]);

  // Another visit finds the panel as it was; everything was asked on the one connection.
  assert.equal(await page.eval('controllerShell.admissions'), await page.eval("new Set(controllerShell.events.map(([id]) => id)).size"));
  await loadTerminalTool('en', { portrait: false, example: 'devices' });
  await page.until("!!document.querySelector('.terminal-tool')", 'the workspace');
  await open(page, 'desktop', 'pixel');
  await page.until(visible('.device-panel [data-device-tool=notifications]'), 'the same tab');
  assert.deepEqual(page.errors, []);
});

test('a phone allowed to be controlled while its screen is open takes the mouse at once', { timeout: 60000 }, async (t) => {
  const { page } = await phonePanel(t);
  await picture(page, 1080, 2400);
  const says = (...caps) => page.eval(async (caps) => {
    const { liveDesktop } = await import('/js/frames/app/state.js');
    const { PROTOCOL_VERSION } = await import('/js/core/proto.js');
    liveDesktop().link.channel.receive(JSON.stringify({ t: 'hello', version: PROTOCOL_VERSION, caps }));
  }, caps);
  const [x, y] = await centre(page, '.stage video');
  const dragged = async () => {
    await page.eval('controllerShell.events.length = 0');
    await drag(page, [x, y], [x, y - 40], [x, y - 80]);
    await settle(page);
    return page.eval("controllerShell.events.filter(([id, { t }]) => id === 'pixel' && ['b', 'm'].includes(t)).map(([, { t, b, d }]) => t === 'b' ? [b, d] : t)");
  };
  await says('desk');
  assert.deepEqual(await dragged(), [], 'watched only');
  await says('desk', 'input', 'touch');
  const sent = await dragged();
  assert.deepEqual(sent.filter((message) => message !== 'm'), [[0, true], [0, false]]);
  assert.ok(sent.slice(sent.findIndex(([b]) => b === 0), -1).includes('m'), `the drag goes between: ${JSON.stringify(sent)}`);
  assert.deepEqual(page.errors, []);
});

test('in portrait the panel stands under the picture, and a tool opened on its own is a page',{ timeout: 60000 }, async (t) => {
  const { page } = await phonePanel(t, { portrait: true });
  const views = await page.eval("controllerShell.events.filter(([id, { t }]) => id === 'pixel' && t === 'desk-open').map(([, { view }]) => view)");
  assert.ok(views.length && views.every(({ w, h }) => w > 0 && h > 0), `the picture is asked for at its size: ${JSON.stringify(views)}`);
  const stage = await box(page, '.stage'), panel = await box(page, '.device-panel');
  assert.ok(stage.top + stage.height <= panel.top + 1 && stage.height > 300, 'both seen');
  assert.equal(panel.width, 390);
  const covered = await page.eval(`(() => { const r = document.querySelector('.device-panel').getBoundingClientRect();
    return !document.elementFromPoint(r.left + 40, r.bottom - 8).closest('.device-panel'); })()`);
  assert.equal(covered, false, 'the keyboard leaves its place to the panel');
  const full = await box(page, `.toolbar [aria-label=${lit(words('tb.full'))}]`);
  assert.ok(full.left + full.width <= 390, 'the desktop\'s own buttons stay in sight');
  await activate(page, `.device-panel [aria-label=${lit(words('inspect.openSeparately'))}]`);
  await page.until(visible('.workspace-layer [data-device-tool=apps] .list-row'), 'its page');
  assert.deepEqual(await texts(page, '.workspace-layer .layer-title > *'), ['Pixel 8', words('inspect.apps')]);
  assert.equal(await page.eval("document.querySelector('.workspace-layer .layer-go').getClientRects().length"), 0, 'it is the whole tool');
  await activate(page, '.workspace-layer .layer-back');
  await page.until(visible('.session .device-panel'), 'back on the phone\'s screen');
  assert.deepEqual(page.errors, []);
});

test('a computer lists its running programs first and the elements of the window chosen', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 850);
  await loadTerminalTool('en', { example: 'devices' });
  await page.until("!!document.querySelector('.terminal-tool')", 'the workspace');
  await open(page, 'apps', 'mac');
  await page.until(visible('[data-device-tool=apps] .list-row'), 'the apps');
  assert.deepEqual(await texts(page, '.device-tool-heading'), [words('inspect.running'), words('inspect.installed')]);
  assert.deepEqual(await texts(page, `[data-device-tool=apps] [aria-label=${lit(words('inspect.uninstall'))}]`), [], 'a computer uninstalls nothing');
  await capture(page, 'computer-apps');
  // Its desktop is not open here, so nothing is done to it and the way there is offered.
  await activate(page, `[data-device-tool=apps] [aria-label=${lit(words('inspect.quit'))}]`);
  await page.until(visible('.toast'), 'the desktop is needed');
  assert.deepEqual(await asked(page, 'mac', 'app_quit'), []);

  await open(page, 'elements', 'mac');
  await page.until(visible('[data-device-tool=elements] .element-row'), 'the tree');
  await activate(page, '[data-device-tool=elements] .picker');
  await page.until(present('.menu:popover-open .menu-item'), 'the windows');
  await page.eval("document.querySelectorAll('.menu:popover-open .menu-item')[1].click()");
  await waitFor(async () => (await asked(page, 'mac', 'ui_tree')).length > 1, 'the other window\'s tree');
  assert.deepEqual((await asked(page, 'mac', 'ui_tree')).map(({ window }) => window), [11, 12]);
  await settle(page);
  await capture(page, 'computer-elements');
  // Each was opened over what showed, which Back returns to.
  await page.eval('history.back()');
  await page.until(visible('.pane.focused [data-device-tool=apps] .list-row'), 'the apps again');
  assert.deepEqual(page.errors, []);
});

test('where an AI client acts is shown on the picture for a moment and takes no input', { timeout: 60000 }, async (t) => {
  const { page } = await phonePanel(t);
  await picture(page, 1080, 2400);
  const act = (message) => page.eval(`controllerShell.say('pixel', { t: 'ai-act', ms: 0, ...${lit(message)} })`);
  const video = () => page.eval(`(() => { const v = document.querySelector('.stage video').getBoundingClientRect(), k = Math.min(v.width / 1080, v.height / 2400);
    return { left: v.left + (v.width - 1080 * k) / 2, top: v.top + (v.height - 2400 * k) / 2, width: 1080 * k, height: 2400 * k }; })()`);
  await act({ display: '0', points: [{ i: 0, x: .5, y: .25 }] });
  const at = await video(), tap = await box(page, '.screen-mark-finger');
  near({ left: tap.left + tap.width / 2, top: tap.top + tap.height / 2 }, { left: at.left + at.width / 2, top: at.top + at.height / 4 }, 'the press');
  assert.equal(await page.eval(`(() => { const r = document.querySelector('.screen-mark-finger').getBoundingClientRect();
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('.screen-marks'); })()`), false);
  await page.until("!document.querySelector('.screen-mark')", 'gone again');
  await act({ display: '0', ms: 300, area: { x: .1, y: .5, w: .8, h: .1 }, points: [{ i: 0, x: .3, y: .8 }, { i: 1, x: .7, y: .2 }, { i: 0, x: .3, y: .6 }, { i: 1, x: .7, y: .4 }] });
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.screen-mark > *')].map((el) => el.getAttribute('class'))"),
    ['screen-mark-area', 'screen-mark-way', 'screen-mark-finger', 'screen-mark-way', 'screen-mark-finger'], 'the way of each finger');
  await capture(page, 'ai-marks');
  await page.until("!document.querySelector('.screen-mark')", 'gone again');
  assert.deepEqual(page.errors, []);
});

test('the AI clients at work are paused, resumed and ended from the desktop\'s bar and the device\'s page', { timeout: 60000 }, async (t) => {
  const { page } = await phonePanel(t);
  await page.eval(`(async () => {
    const { state, setDevices } = await import('/js/frames/app/state.js');
    const { socket } = await import('/js/core/net.js');
    window.signals = [];
    socket.ws = { readyState: WebSocket.OPEN, send: (text) => signals.push(JSON.parse(text)) };
    const sessions = [{ id: 's1', name: 'Claude Code', since: 1 }, { id: 's2', name: 'Codex', since: 2, paused: true }];
    setDevices(state.devices.map((d) => d.id === 'pixel' ? { ...d, ai: { state: 'on', level: 'basic', browser: true, sessions } } : d));
  })()`);
  const press = async (button) => {
    await activate(page, button);
    await page.until(present('.menu:popover-open .menu-item'), 'the menu');
    assert.deepEqual(await texts(page, '.menu:popover-open :is(.menu-label, .menu-item)'),
      ['Claude Code', words('ai.session.pause'), words('ai.session.end'), 'Codex', words('ai.session.resume'), words('ai.session.end')]);
  };
  await press('.desktop-ai');
  await settle(page);
  await capture(page, 'ai-sessions');
  await page.eval("document.querySelectorAll('.menu:popover-open .menu-item')[0].click()");
  await press('.desktop-ai');
  await page.eval("document.querySelectorAll('.menu:popover-open .menu-item')[2].click()");
  await page.eval(`(async () => {
    const { navigate, registerPage } = await import('/js/frames/app/state.js');
    registerPage('detail', (await import('/js/pages/detail.js')).renderDetail);
    navigate('detail', 'pixel');
  })()`);
  await page.until(visible('.detail-ai-now'), 'the device\'s page');
  await press('.detail-ai-now');
  await page.eval("document.querySelectorAll('.menu:popover-open .menu-item')[3].click()");
  assert.deepEqual((await page.eval('signals')).filter(({ type }) => type === 'ai-control'), [['s1', 'pause'], ['s2', 'resume'], ['s2', 'end']]
    .map(([session, action]) => ({ type: 'ai-control', device: 'pixel', session, action })));
  assert.deepEqual(page.errors, []);
});

test('one layout holds a Mac terminal, Linux files, an Android screen with its log and an iPhone screen', { timeout: 120000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1600, 1000, false, 1);
  await loadTerminalTool('en', { portrait: false, example: 'devices' });
  await page.until(visible('.pane.focused .xterm'), 'the Mac\'s terminal');
  const { save, use } = namedLayouts(page);
  await save('Terminal');
  // Each opens as a tab of its own, and its heading is dragged over the first tab into the side of a pane there.
  const count = "[...document.querySelectorAll('.pane')].filter((el) => el.getClientRects().length).length";
  let before = 1;
  const beside = async (tool, computer, target, dx, dy) => {
    await open(page, tool, computer);
    await settle(page);
    await page.until(`${count} === 1`, `${tool} in a tab`);
    const start = await centre(page, '.pane.focused .pane-title');
    await pointer(page, 'mousePressed', start);
    await pointer(page, 'mouseMoved', [start[0] + 14, start[1]]);
    await pointer(page, 'mouseMoved', await centre(page, '.tab .tab-display'));
    await page.until(`${count} === ${before} && ${visible(target)}`, 'the layout');
    await settle(page);
    const { left, top, width, height } = await box(page, target);
    const drop = [left + width * dx, top + height * dy];
    for (const type of ['mouseMoved', 'mouseReleased']) await pointer(page, type, drop);
    await settle(page);
    before += 1;
    assert.equal(await page.eval(count), before, `${tool} beside the others`);
  };
  const pane = (tool) => `.pane:has([data-tool-area=${tool}])`;
  await beside('files', 'linux', '.pane:has(.xterm)', .5, .95);
  await beside('log', 'pixel', pane('files'), .97, .5);
  await beside('desktop', 'pixel', '.pane:has(.xterm)', .97, .5);
  await beside('desktop', 'iphone', pane('desktop'), .97, .5);
  const whole = async (message) => {
    await page.until(`['.pane .xterm', '.pane .files-row', '.pane .log-lines'].every((s) => document.querySelector(s)?.getClientRects().length)`, message);
    await page.until("[...document.querySelectorAll('.pane .session')].filter((el) => el.getClientRects().length).length === 2", 'both screens');
  };
  await whole('all at once');
  await page.until("document.querySelector('.log-lines').textContent.includes('ActivityManager')", 'the log');
  await capture(page, 'layout-mixed');
  await save('Release check');
  await use('Terminal');
  await page.until(`document.querySelectorAll('.pane').length === 1 && document.querySelector('.pane .xterm')`, 'the first layout');
  await use('Release check');
  await whole('the second again');
  // Files moved on, then the layout opened anew: the folder it was saved with.
  const folder = "document.querySelector('.pane .files-surface [aria-current=location]')?.textContent";
  assert.ok(await page.clickText('.pane .files-row .entry-open', 'components'));
  await page.until(`${folder} === 'components'`, 'another folder');
  await use('Release check');
  await page.until(`${folder} === 'deskway'`, 'the folder saved');
  await whole('the second once more');
  // A live desktop asks before the page goes: the person says yes.
  const reloaded = page.send('Page.reload');
  await waitFor(async () => !(await page.send('Page.handleJavaScriptDialog', { accept: true })).error, 'the question');
  await reloaded;
  await page.until("!!window.controllerShell && !!document.querySelector('.pane .log-lines')", 'after a reload');
  await whole('restored');
  // One device goes offline: its panes say so in their places, and the others go on.
  await page.eval("controllerShell.online('pixel', false)");
  await page.until(`document.querySelectorAll('.pane .empty[data-over]').length === 2`, 'the phone\'s two panes');
  assert.equal(new Set(await texts(page, '.pane .empty[data-over]')).size, 1, 'both say the same');
  assert.equal(await page.eval(count), 5);
  assert.ok(await page.eval(visible('.pane .xterm')) && await page.eval(visible('.pane .files-row')));
  await capture(page, 'layout-offline');
  await page.eval("controllerShell.online('pixel', true)");
  await whole('back again');
  assert.deepEqual(page.errors, []);
});

// Every language beside the picture and under it: each control inside the panel at its own size, nothing cut that does
// not end in …, and every row of a list at one height whatever its names.
for (const portrait of [false, true]) test(`the tools fit their panel in every language, ${portrait ? 'portrait' : 'landscape'}`, { timeout: 120000 }, async (t) => {
  const { page, loadTerminalTool } = await phonePanel(t, { portrait });
  for (const lang of LANGS) {
    await loadTerminalTool(lang, { portrait, example: 'devices' });
    await page.eval("controllerShell.theme('light')");
    await open(page, 'desktop', 'pixel');
    for (const tool of ['apps', 'elements', 'log', 'notifications']) {
      await page.until(visible(`.device-panel [data-tab=${tool}]`), 'the panel');
      await activate(page, `.device-panel [data-tab=${tool}]`);
      await page.until(visible(`.device-panel [data-device-tool=${tool}] .device-tool-content`), tool);
      if (tool === 'elements') await page.eval("[...document.querySelectorAll('.element-row')][5].click()");
      await settle(page);
      const faults = await page.eval(`(() => {
        const panel = document.querySelector('.device-panel'), edge = panel.getBoundingClientRect(), faults = [];
        for (const el of panel.querySelectorAll('button, input, dt, h2, h3, .empty p')) {
          const r = el.getBoundingClientRect();
          if (!r.width || el.closest('.element-tree')) continue;
          if (r.left < edge.left - 1 || r.right > edge.right + 1) faults.push(['outside', el.className, el.textContent]);
          if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis') faults.push(['cut', el.className, el.textContent]);
        }
        // The first row has no line over it.
        const heights = [...panel.querySelectorAll('.list-row')].filter((r) => r.offsetHeight).map((r) => r.offsetHeight);
        if (Math.max(...heights) - Math.min(...heights) > 1) faults.push(['rows', ...heights]);
        return faults;
      })()`);
      assert.deepEqual(faults, [], `${lang} ${tool}`);
      if (['en', 'zh-Hans'].includes(lang)) await capture(page, `device-${tool}-${lang}-${portrait ? 'portrait' : 'landscape'}`);
    }
  }
  assert.deepEqual(page.errors, []);
});
