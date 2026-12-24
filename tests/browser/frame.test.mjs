// The app frame (docs/design.md, Page structure): one app bar made once for every page and the workspace, a refresh that
// moves nothing, page titles that never go into an installed window's title bar, and the frame's places in the four
// modes, held to a baseline (SNAPSHOT=1 writes it again after a change that is meant).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { swipe, wheel, touchDrag } from '../browser-input.mjs';
import { centre, LANGS, tap } from '../e2e/harness.mjs';
import { checkToolbar, checkToast, workspaceModes, capture, controlsOf, settle, emulateTitleBar, insets, launch, present, visible } from './harness.mjs';

const lit = JSON.stringify;
const openPage = (page, module, render, admin = false) => page.eval(async (name, entry, asAdmin) => {
  if (asAdmin || name === 'detail') {
    const { state } = await import('/js/frames/app/state.js');
    if (asAdmin) {
      state.me.admin = true;
      state.view = name;
    }
    state.deviceId = state.devices[0].id;
  }
  (await import('/js/pages/' + name + '.js'))[entry]();
}, module, render, admin);
const workspace = (page, move) => page.eval(async (target) => {
  const { openWorkspace } = await import('/js/frames/workspace/open.js');
  return openWorkspace(target);
}, move);

test('Back from a portrait desktop returns to the computer that opened it', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 844, true, 1);
  for (const overlay of [false, true]) for (const theme of ['light', 'dark']) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await loadControllerWindows();
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    const press = controlsOf(page, true);
    await settle(page);
    await press('.card .card-open');
    const preview = '[data-page=detail] :is(button.preview, .display-tile)';
    for (const back of ['bar', 'history']) {
      await press(preview);
      const leaf = '.terminal-tool[data-tool=desktop][data-leaf] .workspace-portrait-bar .title-back';
      await page.until(`!!document.querySelector(${lit(leaf)})?.getClientRects().length`, 'portrait desktop');
      await page.eval("import('/js/session/computers.js').then(({ pageComputers }) => pageComputers.notify())");
      await capture(page, ['leaf', overlay ? 'caption' : 'page', theme, back].join('-'));
      if (back === 'bar') await press(leaf);
      else await page.eval('history.back()');
      await page.until(present(preview), 'back to the computer');
      assert.equal(await page.eval("document.querySelector('[data-page=detail] .title-text').textContent"), 'Workstation');
    }
    await clear();
  }
});

test('desktop shortcuts visit this computer and Back returns to its desktop', { timeout: 90000 }, async t => {
  await workspaceModes(t, async ({ page, phone, press, mode }) => {
    await workspace(page, { type: 'open', tool: 'desktop', computer: 'first' });
    const bar = '.workspace-portrait-bar';
    const more = bar + ' .dropdown > button';
    const desktop = '.terminal-tool[data-tool=desktop] [data-tool-area=desktop] .view-single';
    await page.until(visible(desktop + ' .desktop-surface'), 'Workstation desktop');
    await checkToolbar(page, desktop);
    await capture(page, 'desktop-' + mode);
    assert.equal(await page.eval("!!document.querySelector('.tool-more, .workspace-portrait-bar .connection-status')"), false);
    if (!phone) return;
    {
      const [back, menu] = await page.eval(`['.title-back', '.dropdown > button'].map(selector => {
        const box = document.querySelector('${bar} ' + selector).getBoundingClientRect();
        return { left: box.left, right: box.right, middle: box.y + box.height / 2 };
      })`);
      assert.ok(Math.abs(menu.middle - back.middle) < 1);
    }
    const items = '.menu:popover-open .menu-item';
    for (const label of ['View terminals', 'View files']) {
      await press(more);
      const labels = await page.eval(`[...document.querySelectorAll('${items} .menu-item-label')].map(el => el.textContent)`);
      assert.deepEqual(labels, ['View terminals', 'View files']);
      assert.ok(labels.includes(label));
      await press(items + ':nth-child(' + (labels.indexOf(label) + 1) + ')');
      if (label === 'View terminals') {
        const list = phone ? '.terminal-portrait-computer' : '#group-sidebar-list .side-row[data-computer=first]';
        await page.until(visible(list), 'terminal list');
        await page.until(visible(phone ? '.workspace-heading .computer-filter[data-filtered] .tool-badge'
          : '#group-sidebar .computer-filter[data-filtered]'), 'only Workstation');
        if (phone) assert.deepEqual(await page.eval(`[...document.querySelectorAll('${list} .side-name')].map(el => el.textContent)`), ['Workstation']);
      } else {
        await page.until(visible('[data-tool-area=files] .files-row'), 'Workstation files');
      }
      if (phone) await press('.workspace-heading .title-back');
      else await page.eval('history.back()');
      await page.until(visible(desktop + ' .desktop-surface'), 'Back to Workstation desktop');
    }
    await page.eval("controllerShell.online('first', false)");
    await press(more);
    const disabled = items + '[aria-disabled=true]';
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('${disabled} .menu-item-label')].map(el => el.textContent)`),
      ['View terminals', 'View files']);
    await press(disabled);
    await page.until(`document.querySelector('.toast')?.textContent.includes('Offline')`, 'reason for disabled shortcut');
    await checkToast(page);
    await workspace(page, { type: 'tool', tool: 'terminal' });
  });
});

// docs/design.md, Back: whatever opened another tool (a terminal's menu, a list row's, a card's, a folder's) shows again.
test('Back from another tool returns to the view that opened it', { timeout: 90000 }, async t => {
  const { page, loadControllerWindows } = await launch(t);
  const tool = name => `document.querySelector('#app > .terminal-tool')?.dataset.tool === ${lit(name)}`;
  const title = "document.querySelector('.terminal-portrait-identity .tip-text')?.textContent";
  const inTerminal = `${tool('terminal')} && ${visible('.pane.focused .xterm')}`;
  const picture = `${tool('desktop')} && ${visible('.desktop-surface')}`;
  const folder = name => `${tool('files')} && ${visible('.files-surface .files-row')}
    && document.querySelector('.files-surface [aria-current=location]')?.textContent === ${lit(name)}`;
  const item = async (press, trigger, label) => {
    await press(trigger);
    await page.until(present('.menu:popover-open .menu-item'), label + ' menu');
    assert.ok(await page.clickText('.menu:popover-open .menu-item', label, { exact: true }), label);
  };
  const back = { history: () => page.eval('history.back()') };

  await page.metrics(390, 844, true, 1);
  await loadControllerWindows();
  const press = controlsOf(page, true);
  back.bar = () => page.eval("[...document.querySelectorAll('.terminal-tool .title-back, .terminal-tool .layer-back')].find(el => el.getClientRects().length).click()");
  await workspace(page, { type: 'tool', tool: 'terminal' });
  const row = "document.querySelector('[data-portrait-view=home] .terminal-portrait-row [aria-label=Build]')";
  await page.until(`!!${row}?.getClientRects().length`, 'terminal list');
  for (const way of ['bar', 'history']) {
    // A row of the list.
    await item(press, '.terminal-portrait-row .dropdown > button', 'View desktop');
    await page.until(picture, 'desktop from the list');
    await back[way]();
    await page.until(`${tool('terminal')} && !!${row}?.getClientRects().length`, 'the list again by ' + way);
    // One terminal, and on from what it opened.
    await page.eval(row + '.click()');
    await page.until(`${inTerminal} && ${title} === 'Build'`, 'Build');
    await item(press, '.terminal-portrait-title [aria-label="Terminal actions"]', 'View desktop');
    await page.until(picture, 'desktop from Build');
    await item(press, '.workspace-portrait-bar .dropdown > button', 'View files');
    await page.until(`${tool('files')} && ${visible('.files-surface .files-row')}`, 'files from the desktop');
    await back[way]();
    await page.until(picture, 'the desktop again by ' + way);
    await item(press, '.workspace-portrait-bar .dropdown > button', 'View terminals');
    await page.until(`${tool('terminal')} && !!${row}?.getClientRects().length`, 'terminals from the desktop');
    await back[way]();
    await page.until(picture, 'the desktop once more by ' + way);
    await back[way]();
    await page.until(`${inTerminal} && ${title} === 'Build'`, 'Build again by ' + way);
    await back[way]();
    await page.until(`${tool('terminal')} && !!${row}?.getClientRects().length`, 'then its list');
  }
  // The layer's Go to, a folder moved on in Files, and a new terminal in it.
  await page.eval(row + '.click()');
  await page.until(inTerminal, 'Build');
  await item(press, '.terminal-portrait-title [aria-label="Terminal actions"]', 'View files');
  await page.until(visible('.workspace-layer .files-row'), 'files over Build');
  await page.eval("document.querySelector('.workspace-layer .layer-bar [aria-label^=\"Go to\"]').click()");
  await page.until(folder('deskway'), 'the folder in Files');
  await page.eval("[...document.querySelectorAll('.files-surface .files-row')].find(row => row.querySelector('.entry-open')?.textContent.includes('hooks')).querySelector('.entry-open').click()");
  await page.until(folder('hooks'), 'deeper in Files');
  await item(press, '.files-surface .files-row .entry-menu', 'Open a terminal here');
  await page.until(`${inTerminal} && ${title} !== 'Build'`, 'a terminal in the folder');
  await back.history();
  await page.until(folder('hooks'), 'the folder it was opened in');
  await back.history();
  await page.until(`${inTerminal} && ${title} === 'Build'`, 'Build under the folder');
  // A page opened from the workspace that opens it elsewhere: each step of the history shows what it showed.
  await page.eval("import('/js/frames/app/state.js').then(({ navigate }) => navigate('detail', 'first'))");
  await page.until(present('[data-page=detail] .computer-actions'), 'the computer page');
  await workspace(page, { type: 'open', tool: 'desktop', computer: 'first' });
  await page.until(picture, 'desktop from the page');
  await back.bar();
  await page.until(present('[data-page=detail] .computer-actions'), 'the computer page again');
  await back.history();
  await page.until(`${inTerminal} && ${title} === 'Build'`, 'Build under the page');

  await page.metrics(1280, 800, false, 1);
  await loadControllerWindows({ portrait: false });
  await workspace(page, { type: 'tool', tool: 'terminal' });
  assert.ok(await page.until("!!document.querySelector('.group-sidebar-terminal')?.offsetWidth", 'terminals').then(() => page.clickText('.group-sidebar-terminal', 'Run tests')));
  await page.until(visible('.pane.focused .xterm'), 'Run tests');
  const pane = await page.eval("document.querySelector('.pane.focused').dataset.paneId");
  // The tree may stand on either tool: the pane in view is what Back returns to.
  for (const tree of ['terminal', 'desktop']) {
    if (tree === 'desktop') {
      await page.eval("document.querySelector('.tool-switch [data-tool=desktop]').click()");
      await page.until(tool('desktop'), 'the screens');
      assert.ok(await page.clickText('#tab-rail .tab', 'Run tests'));
      await page.until(`document.querySelector('.pane.focused')?.dataset.paneId === ${lit(pane)}`, 'the terminal tab beside the screens');
    }
    await item(controlsOf(page), '.pane.focused [data-pane-action=pane_more]', 'View desktop');
    await page.until(visible('.pane.focused .desktop-surface'), 'desktop from the pane');
    await back.history();
    await page.until(`document.querySelector('.pane.focused')?.dataset.paneId === ${lit(pane)} && ${tool(tree)}`, 'the pane again, tree on ' + tree);
  }
  assert.deepEqual(page.errors, []);
});

test('both ways Back keep a portrait list subset until the tool changes', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  const press = controlsOf(page, true);
  await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) =>
    setDevices(state.devices.map(d => d.id === 'first' ? { ...d, displays: [{ id: '1', w: 800, h: 600 }] } : d)))`);
  await workspace(page, { type: 'tool', tool: 'desktop' });
  const trigger = '.workspace-heading .computer-filter';
  await press(trigger);
  await press('.menu:popover-open .menu-choice [role=menuitemcheckbox]');
  await press(trigger);
  const subset = "document.querySelectorAll('.screen-wall > section').length === 1 && document.querySelector('.screen-wall [data-computer=first]')";
  for (const back of ['bar', 'history']) {
    await page.until('!!(' + subset + ')', 'filtered desktop');
    await press('.screen-wall .card-open');
    const leaf = '.terminal-tool[data-tool=desktop][data-leaf] .workspace-portrait-bar .title-back';
    await page.until(present(leaf), 'filtered leaf');
    if (back === 'bar') await press(leaf);
    else await page.eval('history.back()');
    await page.until(present(trigger + '[data-filtered]'), back + ' retains filter');
    assert.ok(await page.eval('!!(' + subset + ')'), back);
  }
  await workspace(page, { type: 'tool', tool: 'files' });
  await page.until("document.querySelectorAll('.drives > section').length > 1", 'new tool shows the whole inventory');
  assert.equal(await page.eval(present(trigger + '[data-filtered]')), false);
});

test('phone drags keep the bar and title in sight', { timeout: 120000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 620, true, 1);
  for (const overlay of [false, true]) {
    const clear = await emulateTitleBar(page, { overlay });
    for (const name of ['list', 'detail', 'account', 'devices', 'members', 'relays', 'ai-client', 'mcp-approval', 'settings', 'terminal', 'desktop', 'files']) {
      await page.eval("history.replaceState(null, '', '/')").catch(() => {});
      await loadControllerWindows();
      if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
      const tool = ['terminal', 'desktop', 'files'].includes(name);
      if (tool) await workspace(page, { type: 'tool', tool: name });
      else if (name === 'settings') await page.eval("import('/js/frames/workspace/open.js').then(m => m.openSettings())");
      else if (name !== 'list') await openPage(page, name, 'render' + name.replace(/(^|-)(.)/g, (_, prefix, ch) => ch.toUpperCase()), true);
      if (name === 'settings') await page.until(present('#shortcuts'), 'settings loaded');
      // Its answer draws the page anew, without what is added to it below.
      if (name === 'mcp-approval') await page.until(present('.consent > p'), 'the connection request answered');
      await settle(page);
      await page.eval(`(() => {
        const el = [...document.querySelectorAll('#app > .page, .terminal-portrait-scroll, .view-set, .drives-table')].find(e => e.offsetHeight);
        el.append(Object.assign(document.createElement('div'), { style: 'height:1800px;flex:none' }));
        window.scrollProbe = getComputedStyle(el).overflowY === 'auto' ? el : document.scrollingElement;
      })()`);
      if (name === 'terminal') {
        const bounds = () => page.eval("['.workspace-heading', '.terminal-portrait-home'].map(s => document.querySelector(s).getBoundingClientRect().toJSON())");
        const before = await bounds();
        await tap(page, await centre(page, '.workspace-heading [aria-label=Search]'));
        await page.until(present('.terminal-portrait-home input:not([hidden])'), 'terminal search');
        assert.deepEqual(await bounds(), before);
      }
      const content = () => page.eval(`[document.querySelector('.preview').getBoundingClientRect().top + scrollProbe.scrollTop,
        scrollProbe.scrollHeight - scrollProbe.clientHeight, document.querySelector('.page .heading').offsetHeight]`);
      const resting = name === 'detail' && await content();
      for (let drag = 0; drag < 2; drag++) {
        await page.eval(`window.ended = false;
          (scrollProbe === document.scrollingElement ? document : scrollProbe)
            .addEventListener('scrollend', () => { ended = true; }, { once: true })`);
        await swipe(page, [190, 540], [0, -32], 14);
        await page.until('ended && scrollProbe.scrollTop > 0', name + ' drag ended');
      }
      await settle(page);
      const result = await page.eval(`(() => {
        const bar = document.querySelector('.app-bar').getBoundingClientRect();
        const title = [...document.querySelectorAll('#app .heading')].find(e => e.offsetHeight);
        return [scrollProbe.scrollTop > innerHeight, bar.top, Math.round(title.getBoundingClientRect().top - bar.bottom), title.hasAttribute('data-stuck')];
      })()`);
      if (resting) assert.deepEqual(await content(), resting, 'sticking preserves preview position, scroll range and heading height');
      await capture(page, 'drag-' + (overlay ? 'caption-' : 'page-') + name);
      assert.deepEqual(result, [true, 0, 0, true], name + ' ' + overlay + ' ' + lit(result));
    }
    await clear();
  }
});

test('the app bar is made once and stays the same element on every page and tool', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadControllerWindows();
  await page.eval(`document.querySelector('.app-bar').dataset.probe = 'first'`);
  const same = async (where) => assert.deepEqual(await page.eval(`[document.querySelectorAll('.app-bar').length,
    document.querySelector('.app-bar')?.dataset.probe, document.querySelectorAll('.app-bar-brand img').length]`), [1, 'first', 1], where);
  await same('home');
  for (const tool of ['terminal', 'desktop', 'files']) {
    await page.eval(`document.querySelector('.tool-switch [data-tool=${tool}]').click()`);
    await page.until(`document.querySelector('.terminal-tool')?.dataset.tool === ${lit(tool)}`, tool);
    await same(tool);
  }
  await page.eval(`document.querySelector('.app-bar-settings').click()`);
  await page.until(`!!document.querySelector('[data-page=settings]')`, 'settings');
  await same('settings');
  await page.eval(`document.querySelector('.app-bar-brand').click()`);
  await page.until(`!!document.querySelector('[data-page=list]')`, 'home again');
  await same('home again');
  await openPage(page, 'account', 'renderAccount');
  await same('account');
});

test('home waits on the page ground at the center of the available area', async t => {
  const { page, loadControllerWindows } = await launch(t);
  for (const [width, height, portrait] of [[1280, 800, false], [390, 844, true]]) {
    await page.metrics(width, height, portrait, 1);
    await loadControllerWindows({ portrait });
    await settle(page);
    const result = await page.eval(`(async () => {
      const { state } = await import('/js/frames/app/state.js');
      const { renderList } = await import('/js/pages/list.js');
      state.devicesLoaded = false;
      state.devices = [];
      renderList();
      const wait = document.querySelector('[data-page=list] > [data-state=loading]');
      const dots = wait.querySelector('.spinner');
      const middle = (dots.getBoundingClientRect().top + wait.querySelector('p').getBoundingClientRect().bottom) / 2;
      const room = (document.querySelector('.app-bar').getBoundingClientRect().bottom + innerHeight) / 2;
      const style = getComputedStyle(wait);
      return [Math.abs(middle - room) <= 1, style.boxShadow, style.borderTopWidth, dots.offsetWidth, document.documentElement.scrollHeight];
    })()`);
    assert.deepEqual(result, [true, 'none', '0px', 32, height]);
  }
});

test('a refresh moves nothing on the home page or in the workspace', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows, loadTerminalTool } = await launch(t);
  const places = (selector) => page.eval(`JSON.stringify([...document.querySelectorAll(${lit(selector)})]
    .map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }))`);
  for (const [width, height, touch] of [[1280, 800, false], [390, 844, true]]) {
    await page.metrics(width, height, touch, 1);
    await loadControllerWindows({ portrait: touch });
    await settle(page);
    const home = '.app-bar *, .page .heading, .card, .card *';
    const before = await places(home);
    await page.eval(`import('/js/frames/app/state.js').then(({ render }) => render())`);
    await settle(page);
    assert.equal(await places(home), before, `home ${width}`);
  }
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await settle(page);
  const sidebar = '.app-bar *, #group-sidebar .side-row, #group-sidebar .group-sidebar-row';
  const before = await places(sidebar);
  // The page drawn again, as a message from the server does it.
  await page.eval(`import('/js/frames/app/state.js').then(({ render }) => render())`);
  await settle(page);
  assert.equal(await places(sidebar), before, 'workspace');
});

test('in an installed window the bar is the title bar and page titles stay out of it', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  const clear = await emulateTitleBar(page, { overlay: true });
  await page.metrics(1280, 800, false, 1);
  await loadControllerWindows();
  await insets(page, { x: 0, right: 138, height: 40 });
  await openPage(page, 'account', 'renderAccount');
  await page.until(present('[data-page] .heading h1'), 'the account title');
  assert.deepEqual(await page.eval(`[document.documentElement.dataset.window, document.querySelectorAll('#app-bar-root h1').length,
    !!document.querySelector('#app .heading h1')]`), ['caption', 0, true]);
  await clear();
});

// The frame's places in the four modes: a browser tab and an installed window, landscape and portrait.
test('the frame stands where its baseline says in the four modes', { timeout: 120000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  const file = new URL('./baselines/frame.json', import.meta.url);
  const parts = ['.app-bar', '.app-bar-brand', '.tool-switch', '.app-bar-capsule', '.app-bar-notifications', '.app-bar-language', '.app-bar-theme',
    '.app-bar-settings', '.app-bar-account', '.page .heading', '.page .heading h1'];
  const seen = {};
  for (const [mode, [width, height, touch], overlay] of [['landscape', [1280, 800, false], false], ['landscape-window', [1280, 800, false], true],
    ['portrait', [390, 844, true], false], ['portrait-window', [390, 844, true], true]]) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(width, height, touch, 1);
    await loadControllerWindows({ portrait: touch });
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    await openPage(page, 'account', 'renderAccount');
    await settle(page);
    seen[mode] = JSON.parse(await page.eval(`JSON.stringify(Object.fromEntries(${lit(parts)}.map((selector) => {
      const el = document.querySelector(selector), r = el?.getBoundingClientRect();
      return [selector, !el || !r.width ? null : [r.x, r.y, r.width, r.height].map(Math.round)];
    })))`));
    const portrait = mode.startsWith('portrait');
    assert.ok(seen[mode][portrait ? '.app-bar-capsule' : '.tool-switch'], mode);
    assert.equal(seen[mode][portrait ? '.tool-switch' : '.app-bar-capsule'], null, mode);
    for (const part of ['notifications', 'language', 'theme', 'settings']) assert.ok(seen[mode]['.app-bar-' + part], mode + ' ' + part);
    for (const theme of ['light', 'dark']) {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await settle(page);
      await capture(page, 'frame-' + mode + '-' + theme);
    }
    await clear();
  }
  if (process.env.SNAPSHOT) await writeFile(file, JSON.stringify(seen, null, 2) + '\n');
  assert.deepEqual(seen, JSON.parse(await readFile(file, 'utf8')));
});

// One ground for the frame (styles/tokens.css --view-ground): in portrait the app bar, the title area and what is under
// it stand on the page's ground on every page and in every tool; in the landscape workspace they stand on the frame.
// Both themes, since in dark the two grounds are one colour and a stray one would not show.
test('the app bar and the view stand on one ground, decided by the layout alone', { timeout: 120000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  const grounds = () => page.eval(`(() => {
    const paint = (el) => el && getComputedStyle(el).backgroundColor;
    const probe = document.createElement('i');
    document.body.append(probe);
    const tone = (token) => { probe.style.background = 'var(' + token + ')'; return getComputedStyle(probe).backgroundColor; };
    const out = { ground: tone('--ground'), frame: tone('--frame'), bar: paint(document.querySelector('.app-bar')),
      view: paint(document.querySelector('#app > .terminal-tool:not([hidden])')) ?? paint(document.body),
      heading: paint(document.querySelector('.workspace-heading:not([hidden])')) };
    probe.remove();
    return JSON.stringify(out);
  })()`);
  const clear = (seen) => seen.heading === 'rgba(0, 0, 0, 0)' || seen.heading === null;
  for (const theme of ['light', 'dark']) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await page.metrics(390, 844, true, 1);
    await page.eval(`history.replaceState(null, '', '/')`).catch(() => {});
    await loadControllerWindows({ portrait: true });
    for (const [name, open] of [['home', () => null], ['detail', () => openPage(page, 'detail', 'renderDetail')],
      ...['terminal', 'files'].map((tool) => [tool, () => workspace(page, { type: 'tool', tool })])]) {
      await open();
      await settle(page);
      const seen = JSON.parse(await grounds());
      assert.deepEqual([seen.bar, seen.view, clear(seen)], [seen.ground, seen.ground, true], `${theme} portrait ${name}: ${lit(seen)}`);
    }
    await page.metrics(1280, 800, false, 1);
    // Loaded afresh on My computers, not back into the workspace it was left in.
    await page.eval(`history.replaceState(null, '', '/')`);
    await loadControllerWindows({ portrait: false });
    await workspace(page, { type: 'tool', tool: 'terminal' });
    await settle(page);
    const seen = JSON.parse(await grounds());
    assert.deepEqual([seen.bar, seen.view], [seen.frame, seen.frame], `${theme} landscape workspace: ${lit(seen)}`);
  }
});

// The title area stays under the bar however far its page scrolls (docs/design.md, Page structure): it rises by the room
// above it, then sticks a step smaller with a line under it, and comes back as it was at the top. Long pages, and a
// tool's list in portrait, in the browser and in the installed window, where the page itself scrolls.
test('the title area sticks under the bar and shrinks while its page or list scrolls', { timeout: 180000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  const read = () => page.eval(`(() => {
    const bar = document.querySelector('#app-bar-root').getBoundingClientRect();
    const heading = [...document.querySelectorAll('#app .heading')].find((el) => el.getClientRects().length);
    const h1 = getComputedStyle(heading.querySelector('h1')).fontSize;
    const probe = document.createElement('i'); probe.style.fontSize = 'var(--fs-title)'; document.body.append(probe);
    const small = getComputedStyle(probe).fontSize; probe.remove();
    return JSON.stringify({ bar: Math.round(bar.bottom), top: Math.round(heading.getBoundingClientRect().top), stuck: heading.hasAttribute('data-stuck'), small: h1 === small,
      wide: document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('#app > .page')].some((p) => p.scrollWidth > p.clientWidth) });
  })()`);
  const scroll = (y, where) => page.eval(`(() => { const el = ${where}; el.scrollTop = ${y}; el.dispatchEvent(new Event('scroll')); })()`);
  const pageScroller = `(() => { const p = document.querySelector('#app > .page'); return getComputedStyle(p).overflowY === 'auto' ? p : document.scrollingElement; })()`;
  for (const [mode, [width, height, touch], overlay] of [['landscape', [1280, 600, false], false], ['landscape-window', [1280, 600, false], true], ['portrait', [390, 600, true], false]]) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(width, height, touch, 1);
    await loadControllerWindows({ portrait: touch });
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    await page.eval(`import('/js/frames/workspace/open.js').then(({ openSettings }) => openSettings())`);
    await page.until(present('#shortcuts'), 'settings loaded');
    await settle(page);
    await scroll(2000, pageScroller);
    await settle(page);
    const down = JSON.parse(await read());
    assert.deepEqual([down.top, down.stuck, down.small, down.wide], [down.bar, true, true, false], `${mode} settings scrolled: ${lit(down)}`);
    await scroll(0, pageScroller);
    await settle(page);
    const up = JSON.parse(await read());
    assert.deepEqual([up.stuck, up.small], [false, false], `${mode} settings at the top: ${lit(up)}`);
    await clear();
  }
  await workspace(page, { type: 'tool', tool: 'files' });
  await settle(page);
  const list = `[...document.querySelectorAll('.view-set')].find((el) => el.getClientRects().length)`;
  await page.eval(`(() => { const el = ${list}; el.append(Object.assign(document.createElement('div'), { style: 'height: 2000px' })); })()`);
  await scroll(300, list);
  await settle(page);
  const tool = JSON.parse(await read());
  assert.deepEqual([tool.stuck, tool.small], [true, true], `portrait drive list scrolled: ${lit(tool)}`);
});

// In an installed window the system draws its buttons in the title bar's strip; the bar's own buttons beside them stand
// on their middle line, whatever height the system gives the strip.
test('the bar\'s end buttons share the system buttons\' middle line in an installed window', { timeout: 120000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  for (const height of [32, 40, 48]) {
    const clear = await emulateTitleBar(page, { overlay: true });
    await page.metrics(1280, 800, false, 1);
    await loadControllerWindows();
    await insets(page, { x: 0, right: 138, height });
    await settle(page);
    const middles = JSON.parse(await page.eval(`JSON.stringify([...document.querySelectorAll('.app-bar-end > .btn, .app-bar-end > .dropdown > .btn')]
      .filter((button) => button.getClientRects().length).map((button) => { const r = button.getBoundingClientRect(); return (r.top + r.bottom) / 2; }))`));
    assert.ok(middles.length >= 2 && middles.every((middle) => Math.abs(middle - height / 2) <= 0.5), `${height}: ${lit(middles)}`);
    await clear();
  }
});

test("the bar's menus open beside their buttons", { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  for (const portrait of [false, true]) for (const overlay of [false, true]) for (const theme of ['light', 'dark']) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await page.metrics(portrait ? (overlay ? 560 : 390) : 1280, 844, portrait, 1);
    await loadControllerWindows({ portrait });
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    for (const button of ['.app-bar-language', '.app-bar-theme', '.app-bar-account']) {
      const press = controlsOf(page, portrait);
      await press(button);
      await page.until(present(button + ' + .menu:popover-open'), button + ' opens');
      // Finish the button observer's initial placement before changing only the menu.
      const measure = () => page.eval(`(() => {
        const b = document.querySelector(${lit(button)}).getBoundingClientRect();
        const m = document.querySelector('.menu:popover-open').getBoundingClientRect();
        return { width: m.width, error: m.right - b.right, gap: m.top - b.bottom,
          inside: m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight };
      })()`);
      await settle(page);
      const before = await measure();
      await page.eval(`document.querySelector('.menu:popover-open').style.width = '${before.width + 12}px'`);
      await settle(page);
      const after = await measure();
      assert.ok(after.width > before.width && [before, after].every(({ gap, inside, error }) =>
        gap >= 0 && gap <= 8 && inside && Math.abs(error) <= 1), button + ' ' + lit({ before, after }));
      await page.eval("document.querySelector('.menu:popover-open').style.removeProperty('width')");
      await settle(page);
      await capture(page, [button.slice(1), portrait ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-'));
      await press(button);
      await page.until("!document.querySelector('.menu:popover-open')", button + ' closes');
    }
    await clear();
  }
});

test('computer menu stays beside the title before and after it sticks', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, phone, mode, press }) => {
    await press('.card .card-open');
    const button = '[data-page=detail] > .heading .dropdown > button';
    await page.until(present(button), 'computer menu button');
    await page.metrics(await page.eval('innerWidth'), phone ? 580 : 420, phone, 1);
    await settle(page);
    for (const stuck of [false, true]) {
      if (stuck) {
        if (phone) await touchDrag(page, [190, 490], [190, 180]);
        else await wheel(page, [640, 355], 220);
      }
      await page.until(`document.querySelector('.page > .heading').hasAttribute('data-stuck') === ${stuck}`, 'title position');
      await press(button);
      await settle(page);
      assert.ok(await page.eval(`(() => {
        const b = document.querySelector(${lit(button)}), menu = b.nextElementSibling;
        const anchor = b.getBoundingClientRect(), box = menu.getBoundingClientRect();
        const item = menu.querySelector('.menu-item:enabled'), r = item.getBoundingClientRect();
        return box.top >= anchor.bottom && box.top <= anchor.bottom + 8 && Math.abs(box.right - anchor.right) < 1
          && item.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      })()`), mode + ' stuck=' + stuck);
      await capture(page, 'computer-menu-' + stuck + '-' + mode);
      await press(button);
    }
  }, { home: true, languages: ['en', 'zh-Hans', 'zh-Hant'] }));

// Scrolled to the edge where the title sticks, nothing moves by itself: the title's change of size moves neither the
// page nor the title back (no anchoring, no flip-flop), on a computer's page in portrait and landscape.
test('a page scrolled to where its title sticks stays still', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  for (const [width, height, touch] of [[390, 420, true], [1280, 420, false]]) {
    await page.metrics(width, height, touch, 1);
    await loadControllerWindows({ portrait: touch });
    await openPage(page, 'detail', 'renderDetail');
    await settle(page);
    const report = await page.eval(`(async () => {
      const heading = document.querySelector('.page > .heading'), room = parseFloat(getComputedStyle(heading).marginTop);
      const scroller = document.scrollingElement, seen = [];
      for (const y of [room - 1, room + 1, room + 3, room + 1, 2]) {
        scroller.scrollTop = y;
        for (let frame = 0; frame < 20; frame++) {
          await new Promise(requestAnimationFrame);
          seen.push([y, Math.round(scroller.scrollTop), heading.hasAttribute('data-stuck')]);
        }
      }
      // Within each position: one scroll, one state.
      const flips = seen.filter((entry, i) => i && entry[0] === seen[i - 1][0] && (entry[1] !== seen[i - 1][1] || entry[2] !== seen[i - 1][2]));
      return JSON.stringify(flips);
    })()`);
    assert.equal(report, '[]', `${width}: ${report}`);
  }
});

// A sticky title translates over the list. Compare the original content position at the same scroll offset.
for (const lang of LANGS) test('page headings leave the same gap before content at rest and while stuck in ' + lang, { timeout: 300000 }, t =>
  workspaceModes(t, async ({ page, mode, phone }) => {
    for (const name of ['list', 'detail', 'account', 'devices', 'members', 'relays', 'ai-client', 'settings',
      ...(phone ? ['terminal', 'desktop', 'files'] : [])]) {
      const tool = ['terminal', 'desktop', 'files'].includes(name);
      if (tool) await workspace(page, { type: 'tool', tool: name });
      else if (name === 'settings') {
        await page.eval("import('/js/frames/workspace/open.js').then(m => m.openSettings())");
        await page.until(present('#shortcuts'), 'settings loaded');
      } else if (name !== 'list') await openPage(page, name, 'render' + name.replace(/(^|-)(.)/g, (_, prefix, ch) => ch.toUpperCase()), true);
      await settle(page);
      await page.eval(`(() => {
        const heading = [...document.querySelectorAll('#app .heading')].find(e => e.offsetHeight);
        const surface = [...document.querySelectorAll('#app > .page, .terminal-portrait-scroll, .view-set, .drives-table')].find(e => e.offsetHeight);
        const content = () => heading.closest('.page') ? heading.nextElementSibling :
          [...surface.querySelectorAll(':scope > *, .drives > section')].find(el => el.offsetHeight && !el.matches('.drives'));
        const scroller = getComputedStyle(surface).overflowY === 'auto' ? surface : document.scrollingElement;
        const rect = el => el.getBoundingClientRect();
        const top = rect(heading).top;
        window.titleTest = { heading, scroller, measure: () => {
          const lastLine = heading.querySelector('.computer-status') ?? heading.querySelector('.title-text') ?? heading;
          const lineBottom = rect(lastLine).bottom - rect(heading).top;
          const gap = rect(content()).top + scroller.scrollTop - top - lineBottom;
          const cards = [...document.querySelectorAll('[data-page=detail] > :not(.heading)')].filter(el => el.offsetHeight);
          const status = heading.querySelector('.computer-status');
          const above = status ? rect(status).top - rect(heading.querySelector('.heading-row')).bottom : 0;
          return [above, gap, ...cards.slice(1).map((el, i) => rect(el).top - rect(cards[i]).bottom)];
        } };
        // List refreshes reconcile the surface's children, so keep the extra scroll range outside that list.
        surface.classList.add('title-test');
        if (!document.querySelector('#title-test-style')) document.head.append(Object.assign(document.createElement('style'),
          { id: 'title-test-style', textContent: '.title-test::after { content: ""; display: block; height: 1800px; flex: none }' }));
      })()`);
      for (const stuck of [false, true]) {
        if (stuck) {
          await page.eval('titleTest.scroller.scrollTop = 80');
          await page.until("titleTest.scroller.scrollTop === 80 && titleTest.heading.hasAttribute('data-stuck')", name + ' sticks');
          await settle(page);
        }
        if (tool || name === 'detail') {
          const centres = await page.eval(`(() => {
            const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
            const heading = titleTest.heading;
            return [...heading.querySelectorAll('.heading-end button')].filter(el => el.offsetWidth)
              .map(el => mid(el) - mid(heading.querySelector('.title-text')));
          })()`);
          assert.ok(centres.length && centres.every(d => Math.abs(d) <= .5), mode + name + stuck + ' centres ' + centres);
        }
        const gaps = await page.eval('titleTest.measure()');
        const inset = name === 'detail' ? 6 : 0;
        const expected = [inset, 12 - inset];
        assert.ok(gaps.every((gap, i) => Math.abs(gap - (expected[i] ?? 12)) <= .5), mode + name + stuck + JSON.stringify(gaps));
        if (!stuck || name === 'detail') await capture(page, ['title', name, stuck, mode].join('-'));
      }
      await page.eval('titleTest.scroller.scrollTop = 0');
      await settle(page);
    }
    await page.eval("history.replaceState(null, '', '/')");
  }, { home: true, languages: [lang] }));

test('direct controls fit beside native buttons at narrow caption widths', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, phone, mode }) => {
    if (!phone || !mode.includes('caption')) return;
    for (const right of [120, 138, 156, 157, 192, 193]) {
      await page.metrics(390, 844, true, 1);
      await insets(page, { right, height: 40 });
      await settle(page);
      const boxes = await page.eval(`['capsule','notifications','language','theme','settings','account'].map(part => {
        const { left, right, width } = document.querySelector('.app-bar-' + part).getBoundingClientRect();
        return [left, right, width];
      })`);
      const shown = boxes.filter(box => box[2]);
      assert.equal(shown.length, right <= 156 ? 6 : right <= 192 ? 5 : 4, mode + right + JSON.stringify(boxes));
      assert.ok(await page.eval(visible('.tool-menu > svg:last-child')), 'keep the tool switch arrow');
      assert.ok(shown.every(([x, end], i) => x >= (shown[i-1]?.[1] ?? 0) && end <= 390 - right), mode + right + JSON.stringify(boxes));
      if (right === 138) await capture(page, 'narrow-' + mode);
    }
  }, { home: true, languages: LANGS }));

test('inventory refresh retains scroll and row focus, new navigation starts at the top', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, mode, phone, press }) => {
    await page.eval(`(async () => {
      const { state } = await import('/js/frames/app/state.js');
      const { renderDevices } = await import('/js/pages/devices.js');
      const fetch = window.fetch;
      const rows = Array.from({ length: 22 }, (_, id) => ({ id, label: 'Device ' + id, last_seen: 1 }));
      window.fetch = (url, options) => url === '/api/devices' ? Promise.resolve(Response.json(rows)) : fetch(url, options);
      state.view = 'devices';
      await renderDevices();
      window.refreshInventory = () => { rows[0].label = 'Updated'; return renderDevices(); };
      window.pageTop = () => document.documentElement.dataset.window === 'caption' ? document.querySelector('#app > .page') : document.scrollingElement;
    })()`);
    await page.until(present('[data-page-focus="controller-8"]'), 'device loaded');
    await page.eval(`pageTop().scrollTop = 380; document.querySelector('[data-page-focus="controller-8"]').focus({ preventScroll: true })`);
    await settle(page);
    await page.eval('refreshInventory()');
    await settle(page);
    assert.deepEqual(await page.eval('[pageTop().scrollTop, document.activeElement.dataset.pageFocus]'), [380, 'controller-8'], mode);
    await capture(page, 'devices-refresh-' + mode);
    if (phone) {
      await press('.tool-menu');
      await press('.tool-menu-list:popover-open .menu-item:first-child');
    } else await press('.app-bar-brand');
    await page.until(present('[data-page=list]'), 'home');
    assert.equal(await page.eval('pageTop().scrollTop'), 0, mode);
  }, { home: true, languages: LANGS }));

test('device removal handles refusal, rejection, signed out and success for both destinations', { timeout: 240000 }, t =>
  workspaceModes(t, async ({ page, mode, press }) => {
    await page.eval(`(async () => {
      const { state } = await import('/js/frames/app/state.js');
      const { renderDevices } = await import('/js/pages/devices.js');
      const { t } = await import('/js/core/i18n.js');
      const { setClientLogin, onUnauthorized } = await import('/js/core/net.js');
      setClientLogin('fixture');
      onUnauthorized(() => { window.loggedOut = true; });
      window.notRemoved = t('devices.notRemoved');
      const fetch = window.fetch;
      window.calls = [];
      window.fetch = async (path, options) => {
        if (path === '/api/devices') {
          calls.push('inventory');
          return Response.json([false, true].map((current, id) => ({ current, id, label: 'Browser ' + id, last_seen: 1 })));
        }
        if (options?.method !== 'DELETE') return fetch(path, options);
        calls.push(path);
        if (window.outcome === 'rejected') throw new TypeError('fixture offline');
        return new Response(null, { status: { success: 204, refused: 503, expired: 401 }[window.outcome] });
      };
      state.view = 'devices';
      await renderDevices();
    })()`);
    for (const id of [0, 1]) for (const outcome of ['refused', 'rejected', 'expired', 'success']) {
      const label = [mode, id, outcome].join('-');
      const button = '[data-page-focus="controller-' + id + '"]';
      await page.until(present(button), label);
      await page.eval(`window.outcome = '${outcome}'; window.loggedOut = false; calls.length = 0`);
      await press(button);
      await press('.menu:popover-open .danger');
      await press('.dialog-actions .primary');
      if (id && outcome === 'success') {
        await page.until(present('[data-page=list]'), label + ' reload');
        continue;
      }
      await page.until('window.calls?.length', label + ' request');
      if (outcome === 'expired') await page.until('window.loggedOut', label + ' unauthorized');
      else if (outcome === 'success') await page.until("calls.includes('inventory')", label + ' refreshed');
      else {
        await page.until("document.querySelector('.dialog h2')?.textContent === notRemoved", label + ' failure');
        if (id) await capture(page, 'signout-' + label);
        await press('.dialog-actions button');
      }
      assert.deepEqual(await page.eval('calls'), ['/api/browsers/' + id, ...(outcome === 'success' ? ['inventory'] : [])], label);
      assert.ok(await page.eval("!document.querySelector('.dialog') && !!document.querySelector('[data-page=devices]')"), label);
    }
  }, { home: true, languages: LANGS }));
