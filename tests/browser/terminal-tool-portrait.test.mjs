import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardOf, touchDrag, touch } from '../browser-input.mjs';
import { centre, tap, LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { checkToolbar, controlsOf, launch, capture, activate, clickSteady, settle, present, emulateTitleBar, insets, fromAccountMenu } from './harness.mjs';

test('portrait transfer control moves its progress without toggling on drag', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  assert.ok(await page.clickText('.terminal-portrait-row .list-row', 'Build'));
  await page.until(present('.pane.focused .xterm'), 'terminal open');
  await page.eval(`(async () => {
    const { fileTransferView } = await import('/js/ui/transfer-list.js');
    const { frameBar } = await import('/js/frames/app/frame.js');
    fileTransferView(document.querySelector('.shell-notes'), {
      center: frameBar().transfers, retain() {}, device: () => ({ name: 'Host' }),
    }).operation('Image', () => {}, 'Sending');
  })()`);
  const button = 'body > .transfer-trigger';
  const start = await centre(page, button);
  await touchDrag(page, start, [60, 160]);
  const [x, y] = await centre(page, button);
  assert.ok(Math.abs(x - 60) < 3 && Math.abs(y - 160) < 3);
  assert.ok(await page.eval(`(() => {
    const button = document.querySelector('${button}');
    const note = document.querySelector('.transfer-feedback').getBoundingClientRect();
    return !document.querySelector('.shell-notes .transfer-list') && !button.matches('[aria-expanded=true]')
      && note.top > 160 && note.left >= 0 && note.right <= innerWidth;
  })()`));
  await tap(page, [x, y]);
  await page.until(present(button + '[aria-expanded=true]'), 'tap still expands');
});

test('portrait terminal keeps the unlock input through keyboard resize and repeated lock updates', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  assert.ok(await page.clickText('.terminal-portrait-row .list-row', 'Build'));
  await page.until(present('.pane.focused .xterm'), 'terminal open');
  await page.eval("controllerShell.lock('first')");
  const card = '.pane.focused .workspace-access:not([hidden])';
  const input = card + ' input';
  await page.until(`document.querySelector(${lit(input)})?.checkVisibility({ visibilityProperty: true })`, 'unlock prompt');
  await settle(page);
  await tap(page, await centre(page, input));
  await page.send('Input.insertText', { text: 'fixture' });
  await page.metrics(390, 486, true, 1);
  await settle(page);
  await page.eval("controllerShell.lock('first')");
  await settle(page);
  assert.ok(await page.eval(`document.activeElement.matches(${lit(input)}) && document.activeElement.value.length === 7`));
  await tap(page, await centre(page, card + ' button[type=submit]'));
  await page.until(`!document.querySelector(${lit(card)}) && controllerShell.attached.includes(1)`, 'terminal resumed');
});

test('portrait home explains that the workspace slots are full', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true, example: 'full' });
  const refused = '.terminal-portrait-computer[data-state="blocked"] > .computer-row small';
  await page.until(present(refused), 'computer explains the refusal');
  assert.equal(await page.eval(`document.querySelector(${lit(refused)}).firstChild.dataset.tip`), WEB_TEXTS.en['workspace.full']);
  await capture(page, 'portrait-workspace-refusal');
  const attempts = await page.eval('controllerShell.admissions');
  await page.eval("window.dispatchEvent(new Event('online'))");
  assert.equal(await page.eval('controllerShell.admissions'), attempts);
  assert.equal(await page.eval(present('.terminal-portrait-computer[data-state="blocked"] > .computer-row button:not([hidden])')), false);
});

test('terminal Back owns the leading strip without stealing the overview button', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const overlay of [false, true]) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(390, 844, true, 1);
    await loadTerminalTool('en', { portrait: true });
    if (overlay) await insets(page, { right: 138, height: 40 });
    await page.until(present('.terminal-portrait-row .list-row'), 'home');
    await controlsOf(page, true)('.terminal-portrait-row .list-row');
    await page.until(present('.terminal-portrait-title .title-back'), 'terminal header');
    await settle(page);
    const { back, overview, edge } = await page.eval(`(() => {
      const bar = document.querySelector('.terminal-portrait-title');
      const back = bar.querySelector('.title-back'), title = bar.querySelector('.terminal-portrait-identity');
      const r = back.getBoundingClientRect(), box = title.getBoundingClientRect();
      const hit = (x,y) => document.elementFromPoint(x,y)?.closest('button');
      return { back: r.width >= 44 && r.height === bar.getBoundingClientRect().height &&
        [r.left + 2, r.right - 2].every(x => [r.top + 2, r.bottom - 2].every(y => hit(x,y) === back)),
        overview: hit(box.left + 4, box.top + box.height / 2) === title,
        edge: [r.right - 5, r.bottom - 5] };
    })()`);
    assert.ok(back && overview, JSON.stringify({ overlay, back, overview }));
    await tap(page, edge);
    await page.until(present('[data-portrait-view=home] .terminal-portrait-row'), 'returned via edge');
    await clear();
  }
});

test('portrait Find terminal returns from the terminal to the focused home search', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  const clear = await emulateTitleBar(page, { overlay: false });
  try { await loadTerminalTool('en', { portrait: true }); }
  finally { await clear(); }
  await page.until(present('.terminal-portrait-row .list-row'), 'portrait terminal list');
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
  await page.until(present('[data-portrait-view=terminal] .pane.focused .xterm'), 'terminal open');
  await page.eval("localStorage.setItem('deskway.hwkbd', '1'); document.getElementById('pane-area').focus()");
  await page.until("document.activeElement.matches('.text-box')", 'terminal keyboard focused');
  const { press, key } = keyboardOf(page);
  await press('ControlLeft', true);
  await press('ShiftLeft', true);
  await key('KeyP', { key: 'P' });
  await press('ShiftLeft', false);
  await press('ControlLeft', false);
  await page.until("document.activeElement.matches('[data-portrait-view=home] .terminal-portrait-home input[type=search]:not([hidden])')",
    'home search is open and focused');
  assert.deepEqual(page.errors, []);
});

test('portrait overview keeps the preview ratio and scrolls to the last terminal', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  assert.ok(await page.clickText('.terminal-portrait-row .list-row', 'Build'));
  await page.until(present('.pane.focused .xterm'), 'terminal open');
  await activate(page, '.terminal-portrait-identity');
  await page.until(present('.terminal-portrait-picture'), 'overview open');
  const size = "document.querySelector('.terminal-portrait-picture').offsetHeight";
  const initial = await page.eval(size);
  await page.eval(`controllerShell.list('first', { rows: Array.from({ length: 9 }, (_, i) => ({
    id: i + 1, number: i + 1, title: 'Build ' + (i + 1), group: 'deskway', since: 1, attached: false, name: '',
  })) })`);
  await page.until("document.querySelectorAll('.terminal-portrait-tile').length === 9", 'nine terminals');
  assert.equal(await page.eval(size), initial);
  assert.ok(await page.eval(`(() => {
    const grid = document.querySelector('.terminal-portrait-tiles');
    grid.scrollTop = grid.scrollHeight;
    return grid.scrollTop > 0 && grid.lastElementChild.getBoundingClientRect().bottom <= grid.getBoundingClientRect().bottom;
  })()`));
});

test('portrait pages keep their layout on rotation and preserve the live terminal when switching layouts', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const view = (name) => '[data-portrait-view="' + name + '"]';
  const openRow = (name) => page.clickText('.terminal-portrait-row .list-row', name);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(present(view('home') + ' .terminal-portrait-row'), 'portrait home');
  await page.until('!document.querySelector(".app-bar-capsule .attention-count").hidden', 'the terminal tool says a program waits');
  assert.deepEqual(await page.eval(`(() => {
    const button = document.querySelector('.app-bar-capsule .tool-menu');
    const style = getComputedStyle(button);
    return [button.innerText, button.offsetWidth >= 68, button.offsetHeight, style.backgroundColor, style.borderTopColor];
  })()`), ['Terminal', true, 38, 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  const groupedRows = 'Array.from(document.querySelectorAll(".terminal-portrait-row")).every(row => row.closest("section")?.querySelector(".terminal-portrait-group"))';
  await page.until(groupedRows, 'every home row belongs to a folder or custom group');
  assert.equal(await page.eval('document.querySelectorAll(".xterm").length'), 0);
  assert.equal(await page.eval('controllerShell.terminalChannels'), 0);
  await page.eval('controllerShell.theme("light")');
  await page.until('document.documentElement.dataset.theme === "light"', 'light appearance');
  await capture(page, 'layout-portrait-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'layout-portrait-dark');
  await page.eval('controllerShell.theme("light")');

  // The brand and the three tools share one button. Only Terminal carries the attention count.
  await activate(page, '.tool-menu-name');
  await page.until("document.querySelectorAll('.tool-menu-list:popover-open .menu-item').length === 4", 'home and the three tools');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.tool-menu-list:popover-open .menu-item-icon img')]
    .map(img => [img.src.split('/').pop(), img.offsetWidth])`),
    [['icon-192.png', 24], ['nav-terminal.svg', 24], ['nav-desktop.svg', 24], ['nav-files.svg', 24]]);
  assert.equal(await page.eval("document.querySelector('.tool-menu-list:popover-open .menu-item[aria-checked=true] .menu-item-hint').textContent"), '1');
  await activate(page, '.app-bar-capsule .tool-menu');
  await openRow('Build');
  await page.until(present(view('terminal') + ' .pane.focused .xterm'), 'open terminal');
  await page.until('!document.querySelector(".keypad").inert', 'keyboard ready');
  await capture(page, 'portrait-terminal-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-terminal-dark');
  await page.eval('controllerShell.theme("light")');
  const sizes = 'controllerShell.events.filter(([, event]) => event.t === "resize").length';
  const before = await page.eval(sizes);
  // The bar never slides away: it stays over the terminal, which starts below it.
  await settle(page);
  assert.equal(await page.eval(present('.terminal-portrait-title')), true, 'the bar stays');
  assert.equal(await page.eval(`document.querySelector('.pane.focused').getBoundingClientRect().top >= document.querySelector('.terminal-portrait-title').getBoundingClientRect().bottom`), true, 'the terminal starts below the bar');
  assert.equal(await page.eval(sizes), before, 'the bar does not resize the terminal');

  await activate(page, '.terminal-portrait-identity');
  await page.until(present(view('overview') + ' .terminal-portrait-picture pre'), 'overview renders the open buffer');
  assert.match(await page.eval('document.querySelector(".terminal-portrait-picture pre").textContent'), /\$ Build/);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-picture > span").length'), 1);
  await activate(page, '.terminal-portrait-overview-footer button.picker');
  assert.equal(await page.clickText('.terminal-portrait-overview-footer .menu-item', 'build-box'), true);
  // The group shown is named in the footer; the floating button lists every group, the one shown checked.
  const shownGroup = 'document.querySelector(".terminal-portrait-overview-footer > bdi").textContent';
  const groupButton = '.terminal-portrait-overview-footer .terminal-portrait-groups';
  await page.until(`${shownGroup} === "Home"`, 'the second computer’s overview shows its folder group');
  assert.equal(await page.eval(`!!document.querySelector(${lit(groupButton)})?.getClientRects().length`), false, 'one group: no way to another');
  await activate(page, '.terminal-portrait-overview-footer button.picker');
  assert.equal(await page.clickText('.terminal-portrait-overview-footer .menu-item', 'Workstation'), true);
  await page.until(`${shownGroup} === "All groups"`, 'more than one group: a page with all of them comes first');
  const groupMenu = '.terminal-portrait-overview-footer .menu:popover-open';
  const listed = () => page.eval(`[...document.querySelectorAll(${lit(groupMenu + ' .menu-item')})]
    .map((item) => [item.querySelector('.menu-item-label').textContent, item.getAttribute('aria-checked')])`);
  await activate(page, groupButton);
  assert.deepEqual(await listed(), [['All groups', 'true'], ['Deskway', 'false'], ['Home', 'false']]);
  assert.equal(await page.clickText(groupMenu + ' .menu-item', 'Deskway', { exact: true }), true);
  await page.until(`${shownGroup} === "Deskway"`, 'the group chosen from the menu');
  await activate(page, groupButton);
  assert.deepEqual(await listed(), [['All groups', 'false'], ['Deskway', 'true'], ['Home', 'false']]);
  assert.equal(await page.clickText(groupMenu + ' .menu-item', 'All groups', { exact: true }), true);
  await page.until(`${shownGroup} === "All groups"`, 'back to all groups');
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-tile").length'), 2, 'every terminal of the computer');
  // A swipe over the tiles turns the groups too.
  const [tileX, tileY] = await centre(page, '.terminal-portrait-tiles');
  await touchDrag(page, [tileX, tileY], [tileX - 80, tileY]);
  await page.until(`${shownGroup} === "Deskway"`, 'swipe advances one group');
  await touchDrag(page, [tileX, tileY], [tileX + 80, tileY]);
  await page.until(`${shownGroup} === "All groups"`, 'swipe returns to all groups');
  await capture(page, 'portrait-overview-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-overview-dark');
  await page.eval('controllerShell.theme("light")');
  await page.eval('history.back()');
  await page.until(present(view('terminal')), 'back from overview');
  await settle(page);
  const press = controlsOf(page, true);
  await press('.keypad .kb-expand');
  await page.until(present('.terminal-tool[data-keyboard-open]'), 'keyboard opens');
  await capture(page, 'portrait-keyboard-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-keyboard-dark');
  await page.eval('controllerShell.theme("light")');
  await press('.keypad [data-code="KeyA"]');
  await page.until('controllerShell.keys.includes("a")', 'key reaches terminal');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-tool").hasAttribute("data-keyboard-open")', 'Back hides keyboard');

  await settle(page);
  await press('.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.until(present('.terminal-portrait-title .menu:not([hidden])'), 'terminal menu');
  await capture(page, 'portrait-terminal-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-title .menu:not([hidden])")', 'Back hides menu');
  await press('.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'View files');
  await page.until(present('.workspace-layer:not([hidden]) .files-surface'), 'full-screen files');
  await capture(page, 'portrait-files');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".workspace-layer:not([hidden])")', 'Back hides files');
  await press('.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'Search', { exact: true });
  assert.equal(await page.eval('document.activeElement.matches(".pane .terminal-search input")'), true);
  await activate(page, '.terminal-search button[aria-label=Close]');

  const admissions = await page.eval('controllerShell.admissions');
  const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").length';
  const opened = await page.eval(opens);
  await page.metrics(844, 390, true, 1);
  await page.until(present(view('terminal') + ' .pane.focused .xterm'), 'wide window keeps portrait');
  await page.metrics(390, 844, true, 1);
  await page.until(present(view('terminal') + ' .pane.focused .xterm'), 'narrow window keeps portrait');
  assert.equal(await page.eval('controllerShell.admissions'), admissions);
  assert.equal(await page.eval(opens), opened);
  await page.eval('history.back()');
  await page.until(present(view('home')), 'Back returns to the list');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "close")'), false);

  await page.metrics(844, 390, true, 1);
  assert.equal(await page.eval(present(view('home'))), true);
  assert.ok(await fromAccountMenu(page, 'Switch to landscape layout'));
  await page.until(present('[data-layout="landscape"]'), 'home switch opens landscape');
  // At this width the sidebar is folded: its chips name the terminals.
  await page.until(`[...document.querySelectorAll('#group-sidebar .group-sidebar-chip')].some((chip) => chip.getClientRects().length)`, 'the folded sidebar\'s chips');
  await page.eval(`[...document.querySelectorAll('#group-sidebar .group-sidebar-chip')].find((chip) => (chip.getAttribute('aria-label') ?? chip.textContent).includes('Build')).click()`);
  await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal opened in landscape');
  const reopened = await page.eval(opens);
  await page.eval('window.liveTerminal = document.querySelector(".pane.focused .xterm")');
  await page.metrics(390, 844, true, 1);
  assert.equal(await page.eval(present('[data-layout="landscape"] .pane.focused .xterm')), true);
  await page.eval('document.dispatchEvent(new PointerEvent("pointermove", { pointerType: "touch" }))');
  await tap(page, await centre(page, '.pane.focused .xterm-screen'));
  await activate(page, '.keypad .kb-action[aria-label="Compose"]');
  const draft = 'keep this draft';
  await page.eval(`(() => {
    const input = document.querySelector('.compose-box textarea');
    input.value = ${lit(draft)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const chooseFromAccount = async (label) => assert.ok(await fromAccountMenu(page, label));
  await chooseFromAccount('Settings');
  await page.until(present('[data-page=settings] #layout-label'), 'Layout setting');
  assert.equal(await page.eval('document.querySelector("#layout-label-value").textContent'), 'Landscape');
  await capture(page, 'layout-settings');
  await activate(page, '#layout-label + .dropdown > button');
  assert.equal(await page.clickText('#layout-label + .dropdown .menu-item', 'Portrait'), true);
  assert.equal(await page.eval('document.documentElement.dataset.layout'), 'portrait');
  assert.equal(await page.eval('document.querySelector("#layout-label-value").textContent'), 'Portrait');
  assert.equal(await page.eval('document.querySelector(".pane.focused .xterm") === window.liveTerminal'), true);
  // Leaving the workspace for Settings hides the keyboard and keeps its draft.
  assert.equal(await page.eval(`!!document.querySelector('.compose-box')?.getClientRects().length`), false);
  await page.eval('document.querySelector("[data-page=settings] .title-back").click()');
  // Back from Settings returns where it was opened: the terminal, its draft kept, with no new admission or opening.
  await page.until(`document.querySelector('.compose-box:not([hidden]) textarea')?.value === ${lit(draft)} &&
    !!document.querySelector('.compose-box')?.getClientRects().length`, 'the draft back with the terminal');
  assert.equal(await page.eval('controllerShell.admissions'), admissions);
  assert.equal(await page.eval(opens), reopened);

  await page.eval(`import('/js/frames/workspace/open.js').then(({ openSettings }) => openSettings())`);
  await page.until(present('[data-page=settings] #layout-label'), 'back to Settings');
  await activate(page, '#layout-label + .dropdown > button');
  assert.equal(await page.clickText('#layout-label + .dropdown .menu-item', 'Landscape'), true);
  await page.eval('document.querySelector("[data-page=settings] .title-back").click()');
  await page.until(`document.documentElement.dataset.layout === 'landscape' &&
    !!document.querySelector('.app-bar-account')?.getClientRects().length`, 'back to the landscape workspace');
  await chooseFromAccount('Switch to portrait layout');
  assert.equal(await page.eval('document.querySelector(".pane.focused .xterm") === window.liveTerminal'), true);
  assert.equal(await page.eval(opens), reopened);

  await page.metrics(844, 390, true, 1);
  const beforeReload = await page.eval('performance.timeOrigin');
  await page.send('Page.reload');
  await page.until(`performance.timeOrigin > ${lit(beforeReload)} && ${present('[data-layout="portrait"]')}`, 'reload keeps portrait in a wide window');
  await loadTerminalTool('en', { touch: true });
  assert.equal(await page.eval(present(':root[data-layout="portrait"]')), true, 'a fresh entry keeps the saved choice');
});

test('portrait forgets cached pictures when their terminal, computer or run is gone', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const tile = '.terminal-portrait-tile[aria-label="Build"]';
  const home = '[data-portrait-view="home"]';
  const open = async (title) => {
    assert.equal(await page.clickText('.terminal-portrait-row .list-row', title), true);
    await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal buffer drawn');
  };
  const back = async () => { await page.eval('history.back()'); };
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(present(home + ' .terminal-portrait-row'), 'portrait home');
  for (const [change, restore] of [
    ['controllerShell.list("first", { omit: 1 })', 'controllerShell.list("first")'],
    ['controllerShell.list("first", { epoch: "other-run" })', 'controllerShell.list("first")'],
    ['controllerShell.present("first", false)', 'controllerShell.present("first", true)'],
  ]) {
    await open('Build');
    await back();
    await page.until(present(home), 'Back from Build');
    await open('Run tests');
    await activate(page, '.terminal-portrait-identity');
    assert.equal(await page.eval(present(tile + ' pre')), true, 'the opened terminal has a picture');
    await back();
    await page.until(present('[data-portrait-view="terminal"]'), 'back from overview');
  await settle(page);
    await back();
    await page.until(present(home), 'Back from Run tests');
    await page.eval(change);
    await page.eval(restore);
    await page.until('["Run tests", "Build"].every(title => document.querySelector(".terminal-portrait-scroll").textContent.includes(title))', 'both rows returned');
    await open('Run tests');
    await activate(page, '.terminal-portrait-identity');
    assert.equal(await page.eval(present(tile)), true);
    assert.equal(await page.eval(present(tile + ' pre')), false, change);
    await back();
    await page.until(present('[data-portrait-view="terminal"]'), 'back from overview');
  await settle(page);
    await back();
    await page.until(present(home), 'back to portrait home');
  }
});

test('ending a terminal in portrait also closes its parked landscape split', async t => {
  const { page, loadTerminalTool } = await launch(t);
  const layout = mode => page.eval(`import('/js/frames/app/layout.js').then(m => m.appLayout.select(${lit(mode)}))`);
  await page.metrics(1400, 840, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await page.until(present('.pane.focused .xterm'), 'terminal');
  await activate(page, '.pane.focused [data-pane-action=right]');
  await settle(page);
  if (await page.eval(present('#terminal-computer-dialog[open]'))) {
    await page.clickText('#terminal-computer-dialog[open] button', 'Workstation');
  }
  await page.until("document.querySelectorAll('#panes .xterm').length === 2", 'split');
  await layout('portrait');
  await page.until(present('.terminal-portrait-title'), 'portrait');
  await page.eval('controllerShell.listBeforeEndReply = true');
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  await activate(page, '#confirm-action');
  await page.until(`typeof JSON.parse(localStorage.getItem('deskway.terminals.fixture')).workspace.layout.tabs[0].tree === 'string'`,
    'saved landscape split reduced to one terminal');
  await layout('landscape');
  await page.until(present('#panes .xterm'), 'remaining terminal');
  await settle(page);
  assert.equal(await page.eval("document.querySelectorAll('#panes .pane').length"), 1);
});

test('portrait keeps the working badge running when the terminal title refreshes', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.clickText('.terminal-portrait-row .list-row', 'Build');
  const ring = "document.querySelector('.terminal-portrait-identity .terminal-progress-ring')";
  const update = name => page.eval(`controllerShell.list('first', {rows: [{id: 1, custom_name: '${name}',
    status: {state: 'working', plugin: 'Codex'}}]})`);
  await update('Working');
  await page.until(ring, 'working badge');
  await page.eval(`window.workingBadge = ${ring}; true`);
  await update('Renamed');
  await page.until("document.querySelector('.terminal-portrait-identity bdi')?.textContent === 'Renamed'", 'updated title');
  assert.equal(await page.eval(`window.workingBadge === ${ring}`), true);
});

test('portrait acknowledges unread output once the touch terminal is visible', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(present('.terminal-portrait-row'), 'home');
  const seen = "controllerShell.events.filter(([pc,m]) => pc === 'first' && m.t === 'terminal-seen' && m.id === 1).length";
  await page.clickText('.terminal-portrait-row .list-row', 'Build');
  await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'live');
  await settle(page);
  const before = await page.eval(seen);
  await page.eval("controllerShell.list('first', {rows: [{id: 1, status: {state: 'done', plugin: 'Codex', unread: true}}]})");
  await page.until(seen + ' > ' + before, 'acknowledged');
  await page.eval("window.dispatchEvent(new Event('focus'))");
  assert.equal(await page.eval(seen), before + 1);
  await page.eval("controllerShell.list('first', {rows: [{id: 1, status: {state: 'done', reason: 'error', plugin: 'Codex', unread: true}}]})");
  await page.until(seen + ' === ' + (before + 2), 'a distinct result on the same attachment is acknowledged');
  await page.eval("controllerShell.list('first', {rows: [{id: 1, last_output: 999, status: {state: 'done', reason: 'error', plugin: 'Codex', unread: true}}]})");
  await page.until(seen + ' === ' + (before + 3), 'a later failure can be acknowledged on the same attachment');
});

test('portrait ends the selected terminal after confirmation', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(present('.terminal-portrait-row'), 'terminal rows');
  await page.eval('controllerShell.take("first", 1)');
  await page.clickText('.terminal-portrait-row .list-row', 'Build');
  await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal opens on selection');
  await controlsOf(page, true)('.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  assert.equal(await page.eval(present('#confirm[open] #confirm-action.danger')), true);
  await activate(page, '#confirm-cancel');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "end-terminal")'), false);
  await controlsOf(page, true)('.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  await page.clickText('#confirm-action', 'End terminal');
  await page.until('controllerShell.events.some(([, event]) => event.t === "end-terminal" && event.id === 1)', 'end reaches the host');
});

test('choosing a held terminal stays live across delayed lists in both layouts and all languages', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const portrait of [true, false]) for (const lang of LANGS) {
    await page.metrics(portrait ? 390 : 1100, portrait ? 844 : 700, portrait, 1);
    await loadTerminalTool(lang, { portrait, allHeld: true, example: 'held-' + portrait + '-' + lang });
    const row = portrait ? '.terminal-portrait-row .list-row' : '.group-sidebar-terminal';
    await page.until(present(row), 'terminal rows');
    await page.eval(`
      controllerShell.delayLists('first', true);
      window.cardsShown = 0;
      window.cardsWatch = new MutationObserver((records) => {
        if (document.querySelector('.terminal-holder:not([hidden])') || records.some((record) =>
          record.attributeName === 'hidden' && record.oldValue === null && record.target.matches('.terminal-holder'))) cardsShown++;
      });
      cardsWatch.observe(document.querySelector('#pane-area'), { subtree: true, childList: true,
        attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
    `);
    assert.equal(await page.clickText(row, 'Build'), true);
    await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'output drawn with the stale list');
    const opens = () => page.eval('controllerShell.events.filter(([, event]) => event.t === "open" && event.id === 1).map(([, { take, force }]) => [take, force])');
    assert.deepEqual(await opens(), [[true, null]]);
    assert.equal(await page.eval("cardsShown + document.querySelectorAll('dialog[open]').length"), 0);
    await page.eval("cardsWatch.disconnect(); controllerShell.delayLists('first', false); controllerShell.take('first', 1, true)");
    const holder = '.pane.focused .terminal-holder:not([hidden])';
    await page.until(present(holder), 'the displaced pane shows the holder');
    const words = WEB_TEXTS[lang];
    assert.equal(await page.eval(`document.querySelector(${lit(holder + ' .text')}).textContent`),
      words['terminal.in_use'].replace('{device}', 'Other window'));
    assert.equal(await page.eval(`document.querySelector(${lit(holder + ' button')}).textContent`), words['terminal.continue_here']);
    for (const accept of [false, true]) {
      await activate(page, holder + ' button');
      await page.until(present('#confirm[open]'), 'typing asks once');
      assert.equal(await page.eval('document.querySelector("#confirm-action").textContent'), words['terminal.use_here']);
      assert.equal(await page.eval('document.querySelector("#confirm-cancel").textContent'), words['common.cancel']);
      await activate(page, accept ? '#confirm-action' : '#confirm-cancel');
      if (!accept) await page.until(present(holder), 'cancel leaves the pane and holder');
    }
    await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'forced open draws the terminal');
    assert.equal(await page.eval(present(holder)), false);
    assert.deepEqual(await opens(), [[true, null], [true, null], [true, null], [true, true]]);
  }
});

test('portrait keeps four attachments and shows the evicted terminal picture on return', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true, example: 'switcher' });
  const rows = '.terminal-portrait-row .list-row';
  const select = async (title) => assert.equal(await page.clickText(rows, title), true);
  const drawn = () => page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal painted');
  const home = async () => {
    await page.eval('history.back()');
    await page.until(present('[data-portrait-view=home]'), 'back to the terminal list');
  };
  await page.until(present(rows), 'terminal list');
  for (const title of ['Build', 'Run tests', 'Deploy', 'Review']) {
    await select(title);
    await drawn();
    await home();
  }
  assert.deepEqual(await page.eval('controllerShell.attached'), [21, 22, 23, 24]);
  await select('Build');
  await drawn();
  assert.equal(await page.eval('controllerShell.events.filter(([, m]) => m.t === "open" && m.id === 21).length'), 1);
  await home();
  await select('Monitor');
  await drawn();
  await page.until('controllerShell.attached.length === 4 && !controllerShell.attached.includes(22)', 'fifth choice releases the least recent terminal');
  await home();
  await page.eval('controllerShell.delayOutput("first", true)');
  await select('Run tests');
  const picture = '.pane.focused .terminal-picture:not([hidden])';
  await page.until(present(picture), 'last picture stays visible during the open');
  assert.match(await page.eval(`document.querySelector(${lit(picture)}).textContent`), /Run tests/);
  await page.until('controllerShell.events.filter(([, m]) => m.t === "open" && m.id === 22).length === 2', 'evicted terminal opens again');
  await page.eval('controllerShell.delayOutput("first", false)');
  await drawn();
  assert.equal(await page.eval(present(picture)), false);
});

test('the portrait switcher orders terminals by selection and opens a terminal in the current group', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const title = '.terminal-portrait-title';
  const button = '.terminal-portrait-switch';
  const menu = '.terminal-portrait-switch-menu';
  const iconNames = `[...document.querySelectorAll(${lit(button + ' .tab-icon-tile')})].map((icon) =>
    icon.querySelector('img[src$="/claude-code.svg"]') ? 'claude' :
      icon.querySelector('.sidebar-app-mark') ? 'codex' :
      icon.querySelector('img[src$="/terminal.svg"]') ? 'shell' : null)`;
  const checked = `document.querySelector(${lit(menu + ' [aria-checked=true] bdi')})?.textContent`;
  const names = () => page.eval(`[...document.querySelectorAll(${lit(menu + ' [role=menuitemradio]')})]
    .map((item) => [item.querySelector('bdi').textContent, item.querySelector('.menu-hint').textContent,
      !!item.querySelector('.sidebar-badge')])`);
  const ready = async (name) => {
    await page.until(`document.querySelector('.terminal-portrait-identity bdi')?.textContent === ${lit(name)}`, name + ' in title');
  };
  const open = async (name, order, icons) => {
    await ready(name);
    assert.deepEqual(await page.eval(iconNames), icons);
    assert.equal(await page.eval(`[...document.querySelectorAll(${lit(button + ' .sidebar-badge')})]
      .filter((badge) => getComputedStyle(badge).display !== 'none').length`), 1);
    await activate(page, button);
    assert.deepEqual(await names(), order.map(([name, number]) => [name, '#' + number, true]));
    assert.equal(await page.eval(checked), name);
  };
  await page.metrics(390, 844, true);
  await loadTerminalTool('en', { portrait: true, example: 'switcher' });
  await page.until("document.querySelectorAll('.terminal-portrait-row').length === 6", 'five terminals here and one elsewhere');
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
  const build = ['Build', 2], run = ['Run tests', 1], review = ['Review', 4], deploy = ['Deploy', 12], monitor = ['Monitor', 6];
  await open('Build', [build, run, review, deploy, monitor], ['claude', 'codex', 'codex', 'shell']);
  await settle(page);
  assert.equal(await page.eval(present(title)), true);
  await page.eval('history.back()');
  await page.until(`!document.querySelector(${lit(menu + ':not([hidden])')})`, 'Back closes the switcher');
  assert.equal(await page.eval(present('[data-portrait-view=terminal]')), true);

  await activate(page, button);
  assert.equal(await page.clickText(menu + ' .menu-item', 'Monitor'), true);
  await open('Monitor', [monitor, build, run, review, deploy], ['claude', 'claude', 'codex', 'codex']);
  assert.equal(await page.clickText(menu + ' .menu-item', 'Run tests'), true);
  await open('Run tests', [run, monitor, build, review, deploy], ['codex', 'claude', 'claude', 'codex']);
  assert.equal(await page.eval(`document.querySelector(${lit(menu + ' .terminal-portrait-switch-footer > :first-child')}).className`), 'menu-sep');
  await page.metrics(390, 280, true);
  await page.until(`(() => {
    const list = document.querySelector(${lit(menu)});
    return list.scrollHeight > list.clientHeight && list.getBoundingClientRect().bottom <= innerHeight;
  })()`, 'switcher scrolls in the reduced viewport');
  await settle(page);
  assert.ok(await page.eval(`(() => {
    const list = document.querySelector(${lit(menu)});
    const footer = list.querySelector('.terminal-portrait-switch-footer');
    const top = () => footer.getBoundingClientRect().top;
    list.scrollTop = 0;
    const before = top();
    list.scrollTop = 20;
    return list.scrollTop > 0 && Math.abs(top() - before) <= 1 &&
      footer.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1;
  })()`), 'footer stays visible while the list scrolls');
  await page.metrics(390, 844, true);
  assert.equal(await page.clickText(menu + ' .menu-item', 'New terminal'), true);
  await ready('New shell');
  const request = await page.eval("controllerShell.events.findLast(([, event]) => event.t === 'open' && event.new)");
  assert.equal(request[0], 'first');
  assert.equal(request[1].group, 'deskway');
  await activate(page, button);
  await page.eval(`controllerShell.online(${lit('first')}, false)`);
  await page.until(present(menu + ' .terminal-portrait-switch-footer button:disabled'), 'New terminal unavailable while offline');
  await page.eval('history.back()');
  await page.until(`!document.querySelector(${lit(menu + ':not([hidden])')})`, 'switcher closed');
  await page.eval('history.back()');
  await page.until(present('[data-portrait-view=home]'), 'Back returns home');
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Check logs'), true);
  await ready('Check logs');
  assert.deepEqual(await page.eval(iconNames), ['shell']);
  assert.equal(await page.eval(`(() => {
    const { width, height } = document.querySelector(${lit(button + ' .tab-icons')}).getBoundingClientRect();
    return width === height;
  })()`), true, 'one terminal has a circular switcher');
  assert.deepEqual(page.errors, []);
});

test('a portrait group leaves four pixels after its expanded list', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(present('.terminal-portrait-row'), 'portrait home');
  const [inside, between] = await page.eval(`(() => {
    const [first, second] = [...document.querySelector('.terminal-portrait-computer').querySelectorAll('.computer-members > section')];
    const text = (section) => section.querySelector('.terminal-portrait-group > bdi').getBoundingClientRect();
    const list = first.querySelector('.fold-body').getBoundingClientRect();
    return [list.top - text(first).bottom, text(second).top - list.bottom].map(Math.round);
  })()`);
  assert.equal(between, inside + 4, `${inside} inside a group, ${between} between groups`);
  assert.deepEqual(page.errors, []);
});

test('portrait takes compact sizes with a mouse and full ones with a finger, and leads back to landscape', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const sizes = () => page.eval(`['.app-bar', '.terminal-portrait-group', '.terminal-portrait-row']
    .map((selector) => document.querySelector(selector).offsetHeight)`);
  for (const [finger, expected] of [[true, [48, 44, 56]], [false, [48, 32, 44]]]) {
    await page.metrics(560, 900, finger);
    await loadTerminalTool('en', { portrait: true, touch: finger });
    await page.until(present('.terminal-portrait-row'), 'portrait home');
    assert.deepEqual(await sizes(), expected);
  }
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
  await page.until(present('.terminal-portrait-title'), 'terminal title');
  await page.eval('history.back()');
  await page.until(`!!document.querySelector('.workspace-heading:not([hidden])')?.getClientRects().length`, 'back to the terminal list');
  assert.ok(await fromAccountMenu(page, 'Switch to landscape layout'));
  await page.until("document.querySelector('.terminal-tool').dataset.layout === 'landscape'", 'landscape again');
  assert.deepEqual(page.errors, []);
});

test('the portrait switcher fits the browser and installed title bars at 360 px', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const lang of LANGS) for (const installed of [false, true]) {
    const context = lang + (installed ? ' installed' : ' browser');
    await page.metrics(360, 640, true);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const clear = await emulateTitleBar(page, { overlay: installed });
    try { await loadTerminalTool(lang, { portrait: true, example: 'switcher' }); }
    finally { await clear(); }
    if (installed) await insets(page, { right: 144, height: 32 });
    await page.until(present('.terminal-portrait-row'), context + ' home');
    assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
    await page.until(present('.terminal-portrait-title .terminal-portrait-switch .tab-icon-tile:nth-child(4)'), context + ' stack');
    await page.eval('document.fonts.ready.then(() => true)');
    const geometry = await page.eval(`(() => {
      const button = document.querySelector('.terminal-portrait-switch');
      const title = document.querySelector('.terminal-portrait-identity bdi');
      const actions = button.parentElement.nextElementSibling.querySelector('button');
      const stack = [...button.querySelectorAll('.tab-icon-tile')];
      const box = button.getBoundingClientRect();
      const capsule = button.querySelector('.tab-icons');
      const { width, height } = capsule.getBoundingClientRect();
      const rects = stack.map((tile) => tile.getBoundingClientRect());
      return { label: button.ariaLabel, height: box.height, size: [width, height],
        capsule: parseFloat(getComputedStyle(capsule).borderRadius) >= height / 2 && getComputedStyle(capsule).borderTopWidth === '1px',
        circles: stack.every((tile) => getComputedStyle(tile).borderRadius === '50%'),
        steps: rects.slice(1).map((rect, i) => rect.left - rects[i].left), inside: box.left >= title.getBoundingClientRect().right && box.right <= actions.getBoundingClientRect().left
          && actions.getBoundingClientRect().right <= innerWidth - ${lit(installed ? 144 : 0)},
        readable: title.clientWidth >= title.scrollWidth && title.clientWidth > 0,
        nextToActions: button.parentElement.nextElementSibling.contains(actions) };
    })()`);
    assert.equal(geometry.label, WEB_TEXTS[lang]['terminal.portrait.switchTerminal'], context);
    assert.equal(geometry.height, installed ? 32 : 44, context);
    assert.deepEqual(geometry.size, [54, 30], context);
    assert.deepEqual(geometry.steps, [8, 8, 8], context);
    assert.equal(geometry.capsule && geometry.circles && geometry.inside && geometry.readable && geometry.nextToActions, true,
      `${context} ${JSON.stringify(geometry)}`);
    assert.deepEqual(page.errors, []);
  }
});

test('portrait has no horizontal overflow at 360 px in all three languages', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const lang of LANGS) {
    await page.metrics(360, 640, true, 1);
    await loadTerminalTool(lang, { portrait: true });
    await page.until(present('.terminal-portrait-row'), 'terminal rows in ' + lang);
    const fits = 'document.documentElement.scrollWidth <= innerWidth && ' +
      '[...document.querySelectorAll(".terminal-tool, .terminal-portrait-scroll, .workspace-heading, .terminal-portrait-tiles")]' +
      '.every(e => e.scrollWidth <= e.clientWidth + 1)';
    assert.equal(await page.eval(fits), true, lang);
    await page.eval(`(() => {
      const root = document.documentElement;
      const css = getComputedStyle(root);
      for (const token of ['--fs-caption', '--fs-small', '--fs-body', '--fs-subtitle', '--fs-title']) {
        root.style.setProperty(token, parseFloat(css.getPropertyValue(token)) * 2 + 'px');
      }
    })()`);
    assert.equal(await page.eval(fits), true, lang + ' at 200% text');
    await page.metrics(320, 640, true, 1);
    await settle(page);
    assert.equal(await page.eval(`document.querySelector('.app-bar-account').getBoundingClientRect().right <= innerWidth &&
      document.querySelector('.tool-menu > svg:last-child').getBoundingClientRect().width > 0`), true, lang);
    await page.metrics(360, 640, true, 1);
    await page.clickText('.terminal-portrait-row .list-row', 'Build');
    await page.until(present('.pane.focused .xterm'), 'terminal in ' + lang);
    assert.equal(await page.eval(fits), true, lang);
  }
});

test('portrait keeps group folding and shows terminal and computer states', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(430, 932, true, 1);
  await loadTerminalTool('en', { portrait: true });
  const list = '.terminal-portrait-scroll';
  const rows = list + ' .list-row';
  await page.until('document.querySelector(' + lit(list) + ').textContent.includes("Run tests")', 'computer groups');
  const find = (title) => page.eval('[...document.querySelectorAll(' + lit(rows) + ')].some(e => !e.closest("[inert]") && e.getClientRects().length && e.getAttribute("aria-label") === ' + lit(title) + ')');
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-computer[data-state=offline]").length'), 1);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-computer[data-state=blocked]").length'), 1);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-new").length'), 1);
  const disclosure = '.terminal-portrait-disclosure';
  assert.equal(await page.eval(present(disclosure + '[aria-expanded=true]')), true);
  assert.equal(await find('Build'), true);
  await activate(page, disclosure);
  assert.equal(await find('Build'), false);
  await settle(page);
  assert.equal(await page.eval(`(() => {
    const first = document.querySelector('.terminal-portrait-computer .computer-members > section');
    return first.nextElementSibling.getBoundingClientRect().top - first.getBoundingClientRect().bottom;
  })()`), 0, 'collapsed groups have no extra gap');
  await loadTerminalTool('en', { portrait: true });
  await page.until(present(disclosure + '[aria-expanded=false]'), 'group stays folded after reload');
  assert.equal(await find('Build'), false);
  await activate(page, disclosure);

  await activate(page, '.workspace-heading .heading-end button[aria-label=Search]');
  await page.send('Input.insertText', { text: 'check logs' });
  assert.equal(await find('Check logs'), true);
  assert.equal(await find('Build'), false);
  await activate(page, '.workspace-heading .heading-end button[aria-label=Search]');
  await activate(page, '.workspace-heading .computer-filter');
  await page.clickText('.workspace-heading .menu:not([hidden]) .menu-item', 'Needs attention', { exact: true });
  assert.equal(await find('Run tests'), true);
  assert.equal(await find('Build'), false);
  await activate(page, '.workspace-heading .computer-filter[data-filtered]');
  await page.clickText('.workspace-heading .menu:not([hidden]) .menu-item', 'Waiting', { exact: true });
  assert.equal(await find('Run tests'), true);
  assert.equal(await find('Build'), false); // A notification does not block a running terminal.
  const setMode = async mode => {
    await activate(page, '.workspace-heading .computer-filter[data-filtered]');
    assert.equal(await page.eval("document.querySelector('.menu-grid [aria-checked=true]').textContent"), 'Waiting');
    assert.equal(await page.clickText('.menu-segments .menu-item', mode, { exact: true }), true);
  };
  await setMode('By status');
  const pending = { id: 1, number: 1, title: 'Check logs', group: 'ws:home', since: 1, name: '', attached: false,
    status: { plugin: 'Codex', state: 'waiting' } };
  await page.eval(`controllerShell.list('second', ${lit({ rows: [pending] })})`);
  await page.until('document.querySelectorAll(".terminal-portrait-row").length === 2', 'both waiting computers');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.terminal-portrait-group > bdi'), el => el.textContent)`), ['Waiting']);
  assert.equal(await find('Check logs'), true);
  assert.equal(await find('Run tests'), true);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-computer").length'), 0);
  const actions = '.terminal-portrait-row [aria-label="Terminal actions"]';
  await activate(page, actions);
  await page.until(present('.terminal-portrait-row .menu:popover-open'), 'status actions');
  assert.doesNotMatch(await page.eval("document.querySelector('.menu:popover-open').innerText"), /Move to group/);
  await activate(page, actions);
  await activate(page, '.workspace-heading [aria-label="New terminal"]');
  const picker = '#terminal-computer-dialog[open]';
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll(${lit(picker + ' .list-name')}), el => el.textContent)`),
    ['Workstation', 'build-box', 'Empty computer']);
  await activate(page, picker + ' .dialog-actions button');
  await setMode('By group');
  await page.eval("controllerShell.list('second', { rows: [{ id: 1, status: undefined }] })");
  await page.until('document.querySelectorAll(".terminal-portrait-row").length === 1', 'waiting filter survives changing grouping');
  await activate(page, '.workspace-heading .computer-filter');
  await page.clickText('.workspace-heading .menu:not([hidden]) .menu-item', 'All states', { exact: true });
  assert.equal(await page.eval(present('.workspace-heading .computer-filter[data-filtered]')), false);

  const logs = `document.querySelector(${lit(rows + '[aria-label="Check logs"]')})`;
  await clickSteady(page, logs, (p, at) => touch(p, 'touchStart', [at]));
  await page.until(present('.terminal-portrait-row .menu:not([hidden])'), 'held press opens row menu');
  await touch(page, 'touchEnd', []);
  const group = { id: 'ws:logs', name: 'Logs folder', kind: 'workspace' };
  const moved = { id: 1, number: 1, title: 'Check logs', name: '', since: 30, group: group.id, workspace_group: group.id, cwd: '/work/logs', attached: false };
  await page.eval(`window.moving = document.querySelector('.terminal-portrait-row:has(.menu:popover-open)');
    controllerShell.list('second', ${lit({ groups: [group], rows: [moved] })});`);
  await page.until("moving.closest('section')?.querySelector('.terminal-portrait-group').textContent.includes('Logs folder')", 'row moved to its reported folder');
  assert.equal(await page.eval("!!moving.querySelector('.menu:popover-open')"), true);
  await capture(page, 'portrait-row-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-row .menu:not([hidden])")', 'row menu closes');
  await page.eval(`controllerShell.list('second', { rows: [{ id: 1, cwd: '/work/logs/current' }] })`);
  await page.until("moving.isConnected && moving.querySelector('.terminal-row-status').textContent.endsWith(' · current') && moving.querySelector('.list-row').ariaDescription.includes('/work/logs/current')", 'second snapshot keeps the moved row');

  await page.eval('controllerShell.lock("first")');
  const locked = '.terminal-portrait-computer[data-state=locked]';
  await page.until(present(locked + ' .computer-fold[aria-expanded=false]'), 'locked computer starts closed');
  await activate(page, locked + ' .computer-fold');
  await page.until(present(locked + ' .computer-body:not([inert]) input[type=password]'), 'password form opens');
  assert.equal(await page.eval("document.querySelector('.terminal-portrait-computer[data-state=locked]').innerText.split('Computer locked').length - 1"), 1);
  await capture(page, 'portrait-computer-states');
  await clickSteady(page, logs, tap);
  await page.until(present('.pane.focused .xterm'), 'open on the second computer');
  await page.eval('controllerShell.online("second", false); controllerShell.theme("dark");');
  await page.until(present('.pane.focused[data-away] .emulator'), 'lost connection keeps the last screen');
  await capture(page, 'portrait-reconnecting-dark');
});

// Every way out of a page comes back to where it began, and leaves the page around it as it was: My computers in two
// columns without the workspace's look, one Back from a tool showing all computers, a layer as a page with its own way
// back and its desktop inside it, and the terminal's keyboard only over the terminal.
test('one browser Back leaves Settings opened from a fresh My computers page', { timeout: 30000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadControllerWindows();
  await activate(page, '.app-bar-settings');
  await page.until(present('[data-page=settings] #settings:not([hidden])'), 'Settings');
  await page.eval('history.back()');
  await page.until(present('[data-page=list]'), 'My computers after one Back');
});

test('portrait comes back from Settings, the tools and the layer to where it began', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 844, true, 2);
  await loadControllerWindows();
  const list = present('[data-page="list"]');
  const home = `(${list}) && !document.body.classList.contains('shell-view')
    && getComputedStyle(document.querySelector('[data-page="list"] .grid')).gridTemplateColumns.split(' ').length === 2
    && document.documentElement.scrollWidth === innerWidth`;
  assert.equal(await page.eval(home), true, 'My computers in two columns');
  // The tools stand still while the bar folds what does not fit into its menu (measured in the brand's own face).
  const tools = `document.fonts.ready.then(() => JSON.stringify(document.querySelector('.app-bar-capsule').getBoundingClientRect()))`;
  const first = await page.eval(tools);
  await settle(page);
  assert.equal(await page.eval(tools), first, 'the tools do not move');
  // Warm the workspace once and return home before checking both routes out of Settings.
  await activate(page, '.app-bar-capsule .tool-menu');
  assert.ok(await page.clickText('.tool-menu-list:popover-open .menu-item', 'Terminal', { exact: true }));
  await page.until(present('.terminal-portrait-row'), 'Terminal list');
  await tap(page, await centre(page, '.tool-menu > svg:last-child'));
  assert.ok(await page.clickText('.tool-menu-list:popover-open .menu-item', 'Devices', { exact: true }));
  await page.until(home, 'My computers after the first workspace visit');
  assert.equal(await page.eval("document.querySelector('.tool-menu').innerText"), 'Deskway');
  assert.equal(await page.eval("document.querySelector('.tool-menu-icon img').src === document.querySelector('.app-bar-brand img').src"), true);
  for (const leave of ['history.back()', 'document.querySelector("[data-page=settings] .title-back").click()']) {
    await page.eval(`import('/js/frames/workspace/open.js').then((m) => m.openSettings())`);
    await page.until(`!!document.querySelector('[data-page=settings] .title-back')?.getClientRects().length
      && ${present('[data-page=settings] #settings:not([hidden])')}
      && document.querySelector('[data-page=settings] .heading').getBoundingClientRect().top >=
        document.querySelector('.app-bar').getBoundingClientRect().bottom`, 'Settings below the app bar');
    await activate(page, '.app-bar-capsule .tool-menu');
    await page.until(present('.tool-menu-list:popover-open'), 'tools over Settings');
    assert.equal(await page.eval(present('.tool-menu-list:popover-open [aria-checked=true]')), false);
    await activate(page, '.app-bar-capsule .tool-menu');
    await page.eval(leave);
    await page.until(home, 'My computers as it was after ' + leave);
  }
  // A tool showing all computers: one Back.
  await activate(page, '.app-bar-capsule .tool-menu');
  assert.equal(await page.clickText('.tool-menu-list:not([hidden]) .menu-item', 'Files'), true);
  await page.until(present('.terminal-tool[data-tool=files] .workspace-heading'), 'Files');
  await page.eval('history.back()');
  await page.until(home, 'My computers after Files');

  // Over the terminal: the keyboard bar only while the terminal is in sight.
  await activate(page, '.app-bar-capsule .tool-menu');
  assert.equal(await page.clickText('.tool-menu-list:not([hidden]) .menu-item', 'Terminal'), true);
  // A previous visit can leave a hidden Build row mounted while the tool opens.
  await clickSteady(page, `document.querySelector('.terminal-tool[data-tool=terminal] .terminal-portrait-row [aria-label="Build"]')`, tap);
  await page.until(present('.pane.focused .xterm'), 'the terminal');
  const keyboard = `!!document.querySelector('.keypad')?.getClientRects().length && !document.querySelector('.keypad').hidden`;
  await page.until(keyboard, 'the keyboard bar under the terminal');
  // The terminal's computer shows its link in the terminal's bar, small, also while connected.
  assert.equal(await page.eval(`!!document.querySelector('.terminal-portrait-title .connection-status:not([hidden]) .link-mark')?.getClientRects().length`), true,
    'the link in the terminal\'s bar');
  await controlsOf(page, true)('.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'View files');
  const layerPage = `(() => { const bar = document.querySelector('.workspace-layer:not([hidden]) > .layer-bar.page-bar');
    return !!bar && bar.querySelector('.layer-back').getClientRects().length === 1 && bar.getBoundingClientRect().top === 0; })()`;
  await page.until(`${layerPage} && !!document.querySelector('.workspace-layer .files-surface')`, 'files as a page');
  assert.equal(await page.eval(keyboard), false, 'no keyboard bar over the files');
  await page.eval(`document.querySelector('.workspace-layer .layer-back').click()`);
  await page.until(`document.querySelector('.workspace-layer').hidden && ${keyboard}`, 'the terminal and its keyboard again');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: 'files' }))`);
  await page.until(`document.querySelector('.terminal-tool').dataset.tool === 'files' && !(${keyboard})`, 'Files without the keyboard bar');
  // A desktop in the layer stays inside it, under its bar.
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
  const readme = `[...document.querySelectorAll('[data-tool-area=files] .files-row')].find((row) => row.textContent.includes('README.md'))`;
  await page.until(`!!(${readme})`, 'the folder');
  await page.eval(`(${readme}).querySelector('.entry-menu').click()`);
  assert.equal(await page.clickText('.menu:not([hidden]) .menu-item', 'Open on computer', { exact: true }), true);
  await page.until(`${layerPage} && !!document.querySelector('.workspace-layer .session')`, 'the desktop as a page');
  assert.equal(await page.eval(`document.querySelector('.workspace-layer .session').getBoundingClientRect().top
    >= document.querySelector('.workspace-layer .layer-bar').getBoundingClientRect().bottom`), true, 'the desktop under the bar');
  await checkToolbar(page, '.workspace-layer');
  await capture(page, 'desktop-layer-portrait');
  await page.eval('history.back()');
  await page.until(`document.querySelector('.workspace-layer').hidden && !!(${readme})`, 'Back to the folder');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'desktop', computer: 'first' }))`);
  await page.until(`!!document.querySelector('[data-tool-area=desktop] .toolbar')?.getClientRects().length`, 'the desktop tool\'s toolbar');
  await checkToolbar(page, '[data-tool-area=desktop]');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
  await page.until(`!!(${readme})`, 'the folder again');
  // Each tool opened from another is a step back to it, down to where Files was chosen.
  await page.eval('history.back()');
  await page.until(`!!document.querySelector('[data-tool-area=desktop] .toolbar')?.getClientRects().length`, 'the desktop that opened it');
  await page.eval('history.back()');
  await page.until(`!!(${readme})`, 'the folder that opened the desktop');
  await page.eval('history.back()');
  await page.until(`document.querySelector('.workspace-heading:not([hidden]) h1')?.textContent === 'Files'`, 'then all computers');
  await page.eval('history.back()');
  await page.until(home, 'and My computers');
  assert.deepEqual(page.errors, []);
});

// A computer's update redraws the title area; the filter menu open from it stays open.
test('the narrow portrait filter fits the selected state and stays open while computers change', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(320, 640, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(present('[data-portrait-view="home"] .terminal-portrait-row'), 'portrait home');
  await activate(page, '.workspace-heading .computer-filter');
  assert.ok(await page.eval(`(() => {
    const menu = document.querySelector('.workspace-heading .menu:popover-open');
    const left = el => el.getBoundingClientRect().left;
    const modes = [...menu.querySelectorAll('.menu-segments .menu-item-icon')].map(left);
    const icons = [...menu.querySelectorAll('.menu-grid .menu-item-icon')];
    const checkbox = left(menu.querySelector('[data-filter-choice] > svg'));
    return checkbox === modes[0] && icons.length === 8 &&
      icons.every((icon, i) => left(icon) === modes[i % 2]);
  })()`), 'mode icons, status columns and computer checkboxes share their leading edges');
  await page.clickText('.workspace-heading .menu-grid .menu-item', 'Notification', { exact: true });
  await activate(page, '.workspace-heading .computer-filter');
  const label = "document.querySelector('.workspace-heading .menu:popover-open .menu-grid [aria-checked=true] .menu-item-label')";
  assert.equal(await page.eval(label + '.textContent'), 'Notification');
  assert.equal(await page.eval(`${label}.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(${label}).lineHeight))`), true);
  await page.eval(`controllerShell.online('second', false)`);
  await page.until(`[...document.querySelectorAll('.workspace-heading .menu:popover-open .menu-choice')]
    .some(el => el.innerText.includes('build-box') && el.innerText.includes('Offline'))`, 'filter shows offline computer');
  assert.equal(await page.eval(`!!document.querySelector('.workspace-heading .menu:popover-open')`), true);
});


// Opened from a computer's page, a tool shows that computer and Back returns to the page (docs/design.md, Back): its
// terminals as a list narrowed to it, with none chosen or connected for the person; its files.
test('a computer page opens its terminals as its own list and its files, and Back returns to the page', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadControllerWindows();
  const toDetail = async () => {
    await page.eval(`import('/js/frames/app/state.js').then(({ state, navigate }) => navigate('detail', state.devices[0].id))`);
    await page.until(present('.page[data-page="detail"] .computer-actions'), 'computer page');
  };
  const name = await page.eval(`import('/js/frames/app/state.js').then(({ state }) => state.devices[0].name)`);
  await toDetail();
  assert.equal(await page.clickText('.computer-actions .btn', 'Terminal', { exact: true }), true);
  await page.until(present('[data-portrait-view="home"]'), 'the terminal list');
  await page.until("!!document.querySelector('[data-portrait-view=home] .terminal-portrait-computer > .computer-row')?.offsetWidth", 'computer heading');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-portrait-view="home"] .terminal-portrait-computer > .computer-row')]
    .filter((el) => el.getClientRects().length).map((el) => el.querySelector('bdi, .name')?.textContent ?? el.textContent)`).then((names) => names.map((text) => text.startsWith(name))), [true], 'narrowed to the computer');
  assert.equal(await page.eval(present('[data-portrait-view="terminal"]')), false, 'no terminal chosen');
  await page.eval('history.back()');
  await page.until(present('.page[data-page="detail"]'), 'Back returns to the computer page');

  assert.equal(await page.clickText('.computer-actions .btn', 'Files', { exact: true }), true);
  await page.until(present('.files-surface, .drives-table'), 'its files');
  await page.eval('history.back()');
  await page.until(present('.page[data-page="detail"]'), 'Back from its files returns to the computer page');
});
