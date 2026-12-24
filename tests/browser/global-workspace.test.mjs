import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, clickSteady, drag, hover } from '../browser-input.mjs';
import { centre } from '../e2e/harness.mjs';
import { activate, capture, emulateTitleBar, insets, launch, settle, visible } from './harness.mjs';

async function splitFromSidebar(page, selector, x, y) {
  await page.until(visible(selector), selector);
  await settle(page);
  const start = await centre(page, selector);
  await drag(page, start, [start[0] + 12, start[1]], [x, y]);
  await settle(page);
}

test('resource navigation opens each overview, reuses tabs and restores mixed splits', { timeout: 90000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1440, 900, false, 1);
  await loadTerminalTool('zh-Hans', { portrait: false });
  const switchTo = async (tool, target) => {
    await click(page, await centre(page, '.tool-switch [data-tool=' + tool + ']'));
    await page.until(visible('.pane.focused ' + target), 'switch to ' + tool);
    await settle(page);
  };
  const firstTab = async () => {
    await click(page, await centre(page, '.tab .tab-display'));
    await page.until(visible('.pane .xterm'), 'return to terminal tab');
  };
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  const preview = "document.querySelector('#tab-preview').matches(':popover-open')";
  for (const [tool, target] of [['desktop', '.screen-wall'], ['files', '.drives']]) {
    await switchTo(tool, target);
    await hover(page, '#tabs .tab:first-child .tab-title');
    await page.until(preview, 'terminal preview');
    await hover(page, '#tabs .tab[aria-selected=true] .tab-title');
    assert.equal(await page.eval(preview), false, tool + ' has no hover preview');
  }
  await switchTo('terminal', '.xterm');
  await switchTo('files', '.drives');
  await firstTab();
  await page.until(visible('.side-row[data-item] .side-press'), 'folders');
  assert.ok(await page.eval(visible('.pane.focused .xterm')));
  await splitFromSidebar(page, '.side-row[data-item] .side-press', 1360, 400);
  await capture(page, 'first-split');
  await page.until(visible('.split .files-row'), 'folder next to terminal');
  const label = () => page.eval("document.querySelector('.tab[aria-selected=true] .tab-title').textContent");
  const splitTitle = await label();
  assert.match(splitTitle, /^Build · /);
  await click(page, await centre(page, '.pane .xterm'));
  assert.equal(await label(), splitTitle);
  await switchTo('desktop', '.screen-wall');
  await firstTab();
  await splitFromSidebar(page, '.filter-row .resource-heading', 1100, 850);
  await page.until(visible('.split .screen-wall'), 'screen wall');
  assert.equal(await label(), splitTitle + ' · 桌面');
  const tab = '.tab[aria-selected=true]';
  await hover(page, tab + ' .tab-title');
  await page.until(preview, 'mixed tab preview');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#tab-preview .terminal-row-label'), el => el.textContent)`), ['Build']);
  await page.eval(`document.querySelector('${tab}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await page.until(visible('#dialog-root input'), 'rename tab');
  await page.eval("const input = document.querySelector('#dialog-root input'); input.value = 'Deskway QA'; input.form.requestSubmit()");
  await page.until("document.querySelector('.tab[aria-selected=true] .tab-title').textContent === 'Deskway QA'", 'named tab');
  const snapshot = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminals.fixture')).workspace");
  const grip = await centre(page, '.split.right > .gap');
  await drag(page, grip, [grip[0] + 12, grip[1]], [grip[0] + 100, grip[1]]);
  await settle(page);
  const original = await snapshot();
  const widths = () => page.eval("[...document.querySelectorAll('.split .pane')].map(pane => pane.offsetWidth)");
  const before = await widths();
  assert.ok(original.layout.tabs[0].tree.ratio > .5);
  assert.equal(original.layout.tabs.length, 2);
  assert.equal(Object.keys(original.views).length, 3);
  // During an update the workspace can resume before the first computer list arrives.
  const reload = new URL(await page.eval('location.href'));
  reload.searchParams.set('lateDevices', '1');
  await page.send('Page.navigate', { url: reload.href });
  await page.until("location.search.includes('lateDevices') && !!window.controllerShell", 'cold restart');
  assert.deepEqual(page.errors, []);
  await page.until(visible('.split .files-row'), 'restored folder');
  await page.until(visible('.split .screen-wall'), 'restored wall');
  await page.until(visible('.split .xterm'), 'restored terminal');
  assert.deepEqual((await snapshot()).layout, original.layout);
  assert.equal(await label(), 'Deskway QA');
  await settle(page);
  assert.deepEqual(await widths(), before);
  assert.equal(await page.eval("document.querySelector('#dialog-root').innerText"), '');
  await click(page, await centre(page, tab), 'right');
  assert.ok(await page.clickText('.menu:popover-open .menu-item', '恢复自动命名'));
  assert.equal(await label(), splitTitle + ' · 桌面');
  assert.deepEqual(await page.eval(`(() => {
    const wall = document.querySelector('.screen-wall');
    const part = name => getComputedStyle(wall, '::-webkit-scrollbar' + name);
    return [part('').width, part('-button').display, part('-track').backgroundColor];
  })()`), ['6px', 'none', 'rgba(0, 0, 0, 0)']);
  for (const theme of ['dark', 'light']) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await settle(page);
    await capture(page, 'mixed-' + theme);
  }
  await page.eval("document.querySelector('#group-toggle').click()");
  await settle(page);
  await capture(page, 'rail');
  assert.deepEqual(page.errors, []);
});

test('two folders share one host connection and an expired shell leaves a reusable slot', { timeout: 90000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1400, 840, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
    const channel = pageComputers.link('first').channel;
    window.openedChannels = [];
    for (const key of ['openFileManager', 'openFileContent']) {
      const open = channel[key].bind(channel);
      channel[key] = () => { openedChannels.push(key); return open(); };
    }
    document.querySelector('.tool-switch [data-tool=files]').click();
  })`);
  const folder = '.side-row[data-item] .side-press';
  await page.until(visible(folder), 'folder shortcuts');
  await page.eval("document.querySelector('.tab').click()");
  await page.until(visible('.pane .xterm'), 'terminal tab');
  for (const index of [0, 1]) {
    await settle(page);
    const start = await page.eval(`(() => {
      const box = document.querySelectorAll('${folder}')[${index}].getBoundingClientRect();
      return [box.left + 18, box.top + box.height / 2];
    })()`);
    await drag(page, start, [start[0] + 12, start[1]], [1350, 480]);
    await page.until(`document.querySelectorAll('.resource-pane .files-list').length === ${index + 1}`, 'folder count');
  }
  assert.deepEqual(await page.eval('openedChannels'), ['openFileManager', 'openFileContent']);
  await page.eval("controllerShell.list('first', { rows: [{ id: 2 }] })");
  await page.until(visible('.resource-vacancy'), 'expired terminal');
  await page.eval("document.querySelector('.resource-vacancy .dropdown button').click()");
  await page.until(visible('.resource-vacancy .menu-item'), 'existing terminal choice');
  await page.eval("document.querySelector('.resource-vacancy .menu-item').click()");
  await page.until(visible('.split .xterm'), 'replacement terminal');
  assert.equal(await page.eval("document.querySelectorAll('.split .pane').length"), 3);

  await activate(page, '.pane [data-pane-action=pane_more]');
  await page.clickText('.menu:not([hidden]) .menu-item', 'End terminal');
  await activate(page, '#confirm-action');
  await page.until("document.querySelectorAll('#panes .pane').length === 2", 'explicit end removes the split slot');
  assert.equal(await page.eval("document.querySelectorAll('.resource-vacancy').length"), 0);
  assert.equal(await page.eval("document.querySelectorAll('.resource-pane .files-list').length"), 2);
  assert.deepEqual(page.errors, []);
});

test('each desktop keeps its keyboard and panels in its own pane across splits and resizing', { timeout: 45000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1440, 900);
  await loadTerminalTool('en');
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'open', tool: 'desktop', computer: 'first' }))");
  const pad = '.pane .session .keypad.collapsed';
  await page.until(visible(pad), 'desktop action bar');
  await splitFromSidebar(page, '.side-row[data-computer=second] .side-press', 1400, 400);
  await page.until("document.querySelectorAll('.split .session .keypad.collapsed').length === 2", 'two desktops');
  await splitFromSidebar(page, '.filter-row .resource-heading', 600, 850);
  await page.until(visible('.split .screen-wall:not([hidden])'), 'desktop wall below a desktop');
  const check = async () => {
    await settle(page);
    const offsets = await page.eval(`[...document.querySelectorAll('${pad}')].map(bar => {
      const session = bar.closest('.session');
      const pane = session.getBoundingClientRect(), keys = bar.getBoundingClientRect();
      const picture = session.querySelector('.desktop-surface').getBoundingClientRect();
      return [keys.left - pane.left, keys.right - pane.right, keys.bottom - pane.bottom, picture.bottom - keys.top];
    })`);
    assert.equal(offsets.length, 2);
    assert.ok(offsets.flat().every(n => Math.abs(n) < 1), JSON.stringify(offsets));
  };
  await check();
  const grip = await centre(page, '.split.right > .gap');
  await drag(page, grip, [grip[0] + 12, grip[1]], [grip[0] + 80, grip[1]]);
  await check();
  await page.metrics(1200, 760);
  await check();
  // The system's keyboard covers the page from below: the open keyboard and its picture end above it, and come back.
  const pane = 'document.activeElement.closest(".session")';
  const bottoms = async height => {
    await page.eval(`(() => {
      if (${height}) Object.defineProperty(visualViewport, 'height', { value: ${height}, configurable: true });
      else delete visualViewport.height;
      visualViewport.dispatchEvent(new Event('resize'));
    })()`);
    return page.eval(`[${pane}.querySelector('.keypad').getBoundingClientRect().bottom,
      ${pane}.querySelector('.desktop-surface').getBoundingClientRect().bottom - ${pane}.querySelector('.keypad').getBoundingClientRect().top]`);
  };
  await clickSteady(page, "document.querySelector('.split .session .kb-expand')");
  await clickSteady(page, "document.querySelector('.split .session .kb-ime')");
  await page.until("document.activeElement.matches('.typer')", 'the input method’s text box');
  assert.deepEqual(await bottoms(460), [460, 0]);
  assert.equal((await bottoms(null))[0], 760);
  // A panel stays inside its own desktop where that is narrower than the panel.
  await page.metrics(1000, 760);
  await page.eval("import('/js/frames/app/state.js').then(({ liveDesktop }) => liveDesktop().clip.ui.button.click())");
  await page.until(visible('.panel.clip'), 'the clipboard panel');
  const [room, left, right] = await page.eval(`(() => {
    const panel = document.querySelector('.panel.clip'), pane = panel.closest('.session').getBoundingClientRect(), box = panel.getBoundingClientRect();
    return [pane.width, box.left - pane.left, pane.right - box.right];
  })()`);
  assert.ok(room < 440 && left >= 0 && right >= 0, JSON.stringify([room, left, right]));
  assert.deepEqual(page.errors, []);
});

test('static terminal heading shares the filter with pinnable desktop and file overviews', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1440, 900, false, 1);
  await loadTerminalTool('zh-Hans', { portrait: false });
  const press = async selector => {
    await page.until(visible(selector), selector);
    await click(page, await centre(page, selector));
    await settle(page);
  };
  const filter = '#group-sidebar .computer-filter';
  const title = '#group-sidebar .resource-heading';
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  const titleMetrics = () => page.eval(`(() => {
    const name = document.querySelector('#group-sidebar .resource-heading > span');
    const range = document.createRange();
    range.selectNodeContents(name);
    const { x, y, height } = range.getBoundingClientRect();
    const icon = name.previousElementSibling;
    const box = icon?.getBoundingClientRect();
    if (!icon?.matches('svg') || !box.width || box.right > x) throw Error('missing leading resource icon');
    return [x, y, height, getComputedStyle(name).font, box.x, box.y, box.width, box.height];
  })()`);
  const reference = await titleMetrics();
  assert.equal(await page.eval("document.querySelector('#group-sidebar .resource-heading').matches('button')"), false);
  await press(title);
  assert.equal(await page.eval(visible('.pane.focused .xterm')), true);
  await press(filter);
  await press('.menu:popover-open .menu-choice [role=menuitemcheckbox]');
  await press(filter);
  const count = area => page.eval("document.querySelectorAll('.pane.focused " + area + " [data-computer]').length");
  for (const [tool, area] of [['desktop', '.screen-wall'], ['files', '.drives']]) {
    await press('.tool-switch [data-tool=' + tool + ']');
    assert.equal(await count(area), 1);
    assert.deepEqual(await titleMetrics(), reference);
    const anchor = await centre(page, filter);
    await hover(page, title);
    await settle(page);
    assert.deepEqual(await centre(page, filter), anchor);
    assert.deepEqual(await titleMetrics(), reference);
    assert.equal(await page.eval("getComputedStyle(document.querySelector('.overview-hint')).opacity"), '1');
    await capture(page, 'heading-' + tool);
  }
  await press('.pane.focused .pane-label [aria-pressed=false]');
  await press(filter);
  await press('.menu:popover-open > [role=menuitemcheckbox]');
  await press(filter);
  assert.equal(await count('.drives'), 1);
  await press(title);
  assert.ok(await count('.drives') > 1);
  assert.deepEqual(page.errors, []);
});

test('portrait startup returns to the last tool home even after entering a terminal', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadControllerWindows({ portrait: true });
  const select = tool => page.eval(`document.querySelector('.tool-switch [data-tool=${tool}]').click()`);
  const reload = async selector => {
    await page.eval('window.beforeReload = true');
    await page.send('Page.reload');
    await page.until('!window.beforeReload && ' + visible(selector), selector);
  };
  await select('terminal');
  const home = '.terminal-tool[data-portrait-view=home] .terminal-portrait-row';
  await page.until(visible(home), 'terminal home');
  assert.ok(await page.clickText('.terminal-portrait-row .list-row', 'Build'));
  await page.until(visible('.pane.focused .xterm'), 'terminal detail');
  await reload(home);
  for (const tool of ['desktop', 'files']) {
    await select(tool);
    const overview = '.terminal-tool[data-tool=' + tool + ']:not([data-leaf])';
    await page.until(visible(overview), tool);
    await reload(overview);
  }
  await page.eval("document.querySelector('.app-bar-brand').click()");
  await page.until(visible('[data-page=list]'), 'home');
  await reload('[data-page=list]');
  assert.deepEqual(page.errors, []);
});

test('home and workspace keep navigation targets stable through terminal switches', async t => {
  const { page, loadControllerWindows, reopenWorkspace } = await launch(t);
  await emulateTitleBar(page, { overlay: true });
  await page.metrics(1280, 850, false, 1);
  await loadControllerWindows({ portrait: false });
  await insets(page, { right: 138, height: 40 });
  const point = tool => centre(page, '.tool-switch [data-tool=' + tool + ']');
  await settle(page);
  const start = await point('files');
  for (const tool of ['files', 'desktop', 'terminal', 'files', 'terminal', 'desktop']) {
    await click(page, await point(tool));
    await page.until(visible('.terminal-tool[data-tool=' + tool + ']'), 'switch from home to ' + tool);
    await settle(page);
    assert.deepEqual(await point('files'), start);
    if (tool !== 'terminal') await page.until(visible('.pane.focused ' + (tool === 'files' ? '.drives' : '.screen-wall')), tool);
  }
  await click(page, await point('terminal'));
  await page.until(visible('#group-sidebar .group-sidebar-terminal'), 'session list');
  await click(page, await centre(page, '#group-sidebar .group-sidebar-terminal'));
  await page.until(visible('.pane.focused .xterm'), 'terminal selected');
  for (const tool of ['desktop', 'files', 'terminal']) {
    await click(page, await point(tool));
    await page.until(visible('.terminal-tool[data-tool=' + tool + ']'), 'switch with an attached terminal to ' + tool);
  }
  await page.until(visible('.pane.focused .xterm'), 'return to selected session');
  const tabs = browser => browser.eval("[...document.querySelectorAll('#tabs .tab')].map(el => el.dataset.tabId)");
  const before = await tabs(page);
  assert.ok(before.length >= 3);
  assert.deepEqual(page.errors, []);
  const rightInset = browser => browser.eval(`(() => {
    const right = s => document.querySelector(s).getBoundingClientRect().right;
    return right('.app-bar-start') - right('.tool-switch');
  })()`);
  assert.equal(await rightInset(page), 0);
  const grip = await centre(page, '#group-sidebar-divider');
  await drag(page, grip, [grip[0] + 12, grip[1]], [grip[0] + 80, grip[1]]);
  await settle(page);
  const resized = await point('files');
  assert.ok(resized[0] > start[0] + 60);
  assert.equal(await rightInset(page), 0);
  const next = await reopenWorkspace();
  assert.equal((await centre(next, '.tool-switch [data-tool=files]'))[0], resized[0]);
  await next.until(visible('.pane.focused .xterm'), 'terminal restored');
  assert.equal((await centre(next, '.tool-switch [data-tool=files]'))[0], resized[0]);
  assert.deepEqual(await tabs(next), before);
  assert.deepEqual(next.errors, []);
});

test('restoring an obsolete terminal overview keeps the other panes usable', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 850, false, 1);
  await loadControllerWindows({ portrait: false });
  await page.eval(`localStorage.setItem('deskway.terminals.fixture', JSON.stringify({
    workspace: { version: 1, epoch: null, layout: { selected: 'old', waiting: [], tabs: [
      { id: 'old', tree: 'view:old', focus: 'view:old' }, { id: 'drive', tree: 'view:drive', focus: 'view:drive' }
    ] }, views: { 'view:old': { tool: 'terminal', computer: null, folder: false },
      'view:drive': { tool: 'files', computer: null, folder: false } } }
  }))`);
  for (const tool of ['terminal', 'desktop', 'files']) {
    await click(page, await centre(page, '.tool-switch [data-tool=' + tool + ']'));
    await page.until(visible('.terminal-tool[data-tool=' + tool + ']'), tool);
    await settle(page);
  }
  assert.equal(await page.eval("document.querySelectorAll('#tabs .tab').length"), 2);
  assert.equal(await page.eval(visible('.pane.focused .drives')), true);
  assert.deepEqual(page.errors, []);
});

test('landscape module switches animate the wells and the tree in both sidebar modes', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 850, false, 1);
  await loadTerminalTool('en', { portrait: false });
  const motion = value => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
  const switchTo = tool => page.eval(`(async () => {
    const { openWorkspace } = await import('/js/frames/workspace/open.js');
    const buttons = document.querySelector('.tool-switch');
    const tree = document.querySelector('#group-sidebar-scroll');
    buttons.getBoundingClientRect();
    await openWorkspace({ type: 'tool', tool: '${tool}' });
    const changes = buttons.getAnimations({ subtree: true }).map(a => a.transitionProperty);
    return [tree.getAnimations().filter(a => a.id === 'switch').length,
      changes.includes('width'), changes.includes('height'), changes.includes('opacity')];
  })()`);
  await motion('no-preference');
  await settle(page);
  assert.deepEqual(await switchTo('desktop'), [1, true, false, true]);
  assert.ok(await page.eval(`(() => {
    const sidebar = document.querySelector('#group-sidebar'), frame = document.querySelector('#pane-area');
    const card = frame.querySelector('.pane.focused');
    const width = card.offsetWidth, left = frame.getBoundingClientRect().left;
    document.querySelector('#group-toggle').click();
    const fold = sidebar.getAnimations()[0];
    fold.currentTime = fold.effect.getTiming().duration / 2;
    const edge = frame.getBoundingClientRect().left;
    return edge < left && edge === sidebar.getBoundingClientRect().right && card.offsetWidth === width;
  })()`), 'the frame follows the folding sidebar while its card keeps its width');
  await page.until("document.querySelector('#group-sidebar.sidebar-compact') && !document.querySelector('[data-sidebar-motion]')", 'folded');
  await settle(page);
  assert.deepEqual(await switchTo('files'), [1, false, true, true]);
  await motion('reduce');
  await settle(page);
  assert.deepEqual(await switchTo('terminal'), [0, false, false, false]);
});

test('caption tabs and module buttons accept a pointer after focusing the terminal', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await emulateTitleBar(page, { overlay: true });
  await page.metrics(1360, 850, false, 1.5);
  await loadControllerWindows({ portrait: false });
  await insets(page, { right: 138, height: 40 });
  await page.eval(`Promise.all([import('/js/ui/focus.js').then(m => m.installFocusRule()),
    import('/js/ui/tip.js').then(m => m.installClipTips('.tip-text'))])`);
  const press = async (selector, target) => {
    await page.until(visible(selector), selector);
    await hover(page, selector);
    // CDP bypasses native caption hit testing. Check the wells as well as the clicks.
    const regions = await page.eval(`(() => {
      const tools = document.querySelector('.tool-switch');
      return [null, '::before', '::after'].map(part => getComputedStyle(tools, part).getPropertyValue('app-region'));
    })()`);
    assert.deepEqual(regions, ['no-drag', 'no-drag', 'no-drag'], selector);
    await click(page, await centre(page, selector));
    await settle(page);
    assert.deepEqual(page.errors, []);
    await page.until(visible(target), selector + ' opens ' + target);
  };
  const tool = name => '.tool-switch [data-tool=' + name + ']';
  const terminal = '.pane.focused .xterm';
  const drives = '.pane.focused .drives';
  const wall = '.pane.focused .screen-wall';
  await press(tool('files'), drives);
  await press(tool('desktop'), wall);
  await press(tool('terminal'), '#group-sidebar .group-sidebar-terminal');
  await press('#group-sidebar .group-sidebar-terminal', terminal);
  const tab = index => '#tabs .tab:nth-child(' + index + ') .tab-display';
  const order = await page.eval("[...document.querySelectorAll('#tabs .tab')].map(el => el.ariaSelected)");
  const active = order.indexOf('true') + 1;
  const [files, desktop] = [1, 2, 3].filter(i => i !== active);
  for (const [index, target] of [[files, drives], [active, terminal], [desktop, wall], [active, terminal]]) {
    await press(tab(index), target);
  }
  await press(tool('files'), drives);
  await press(tool('terminal'), terminal);
  await press(tool('desktop'), wall);
});

test('popouts isolate the terminal and resource layouts from the opener', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1440, 900, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await page.eval(() => {
    window.launch = window.open;
    window.open = () => null;
    window.originalPane = document.querySelector('.pane.focused');
    sessionStorage.setItem('deskway.transfers.fixture', '[]');
  });
  const button = '.pane.focused button[aria-label="Open in a separate window"]';
  const press = async selector => click(page, await centre(page, selector));
  await press(button);
  assert.ok(await page.eval('originalPane.isConnected'));
  await page.eval('window.open = (...args) => window.child = launch(...args)');
  for (const target of ['.xterm', '.drives', '.screen-wall']) {
    const tool = target === '.drives' ? 'files' : 'desktop';
    if (target !== '.xterm') await press('.tool-switch [data-tool=' + tool + ']');
    await page.until(visible('.pane.focused ' + target), 'source ' + target);
    await settle(page);
    const id = await page.eval("document.querySelector('.pane.focused').dataset.paneId");
    await press(button);
    await page.until("!!child?.document.querySelector('.pane.focused " + target + "')?.offsetWidth", 'child ' + target);
    assert.deepEqual(await page.eval("[child.document.querySelectorAll('.pane').length, child.document.querySelector('.pane').dataset.paneId, child.document.querySelector('#group-sidebar').offsetWidth]"), [1, id, 0]);
    if (target !== '.screen-wall') {
      assert.deepEqual(await page.eval("[sessionStorage, child.sessionStorage].map(s => s.getItem('deskway.transfers.fixture'))"), ['[]', null]);
      const card = await page.eval("JSON.parse(child.sessionStorage.getItem('deskway.terminals.fixture')).workspace");
      assert.deepEqual(card.layout.tabs.map(tab => tab.tree), [id]);
      assert.ok([...Object.keys(card.views ?? {}), ...Object.keys(card.lastShown ?? {})].every(key => key === id));
    }
    const saved = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminals.fixture')).workspace.layout");
    const layout = await saved();
    assert.ok(!layout.tabs.some(tab => tab.tree === id));
    await page.eval("child.document.querySelector('.pane-label button:last-child').click()");
    await page.until('child.closed', 'closing last pane closes popup');
    assert.deepEqual(await saved(), layout);
    await page.send('Page.bringToFront');
  }
  assert.deepEqual(page.errors, []);
});

test('popping a folder out of a split expands the terminal and preserves the folder on reload', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1400, 840, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await click(page, await centre(page, '.tool-switch [data-tool=files]'));
  await page.until(visible('.side-row[data-item] .side-press'), 'folder shortcuts');
  await click(page, await centre(page, '.tab .tab-display'));
  await page.until(visible('.pane .xterm'), 'terminal restored');
  await splitFromSidebar(page, '.side-row[data-item] .side-press', 1350, 480);
  await page.until(visible('.split .files-row'), 'split folder');
  await settle(page);
  const before = await page.eval(() => {
    const open = window.open;
    window.open = (url, name, features) => {
      window.popupFeatures = features;
      return window.child = open(url, name, features);
    };
    const pane = document.querySelector('.split .resource-pane');
    const { width, height } = pane.getBoundingClientRect();
    return [pane.querySelector('.pane-title').textContent, Math.round(width), Math.round(height)];
  });
  await click(page, await centre(page, '.resource-pane button[aria-label="Open in a separate window"]'));
  const ready = "!!child.document.querySelector('.resource-pane .files-row')?.offsetWidth";
  await page.until(ready, 'folder in child');
  assert.ok((await page.eval('popupFeatures')).endsWith(`,width=${before[1]},height=${before[2]}`));
  assert.ok(await page.eval(visible('.pane .xterm')));
  assert.equal(await page.eval("document.querySelectorAll('.split').length"), 0);
  assert.equal(await page.eval("child.document.querySelector('.pane-title').textContent"), before[0]);
  await page.eval('window.firstDocument = child.document; child.location.reload()');
  await page.until('child.document !== firstDocument && ' + ready, 'folder after reload');
  assert.equal(await page.eval("child.document.querySelector('.pane-title').textContent"), before[0]);
  await page.eval('child.close()');
  assert.deepEqual(page.errors, []);
});
