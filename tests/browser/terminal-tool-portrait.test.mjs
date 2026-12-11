import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardOf } from '../browser-input.mjs';
import { LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch, capture, activate, clickSteady, visible, emulateTitleBar, insets } from './harness.mjs';

test('portrait home retries a computer whose workspace slots were full', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true, example: 'full' });
  const retry = '.terminal-portrait-computer[data-state="unavailable"] button:not([hidden])';
  await page.until(visible(retry), 'computer offers retry after refusal');
  const refused = '.terminal-portrait-computer[data-state="unavailable"] [role="status"]';
  assert.equal(await page.eval(`document.querySelector(${lit(refused)}).textContent`), WEB_TEXTS.en['workspace.full']);
  await capture(page, 'portrait-workspace-refusal');
  const attempts = await page.eval('controllerShell.admissions');
  await activate(page, retry);
  await page.until(`[...document.querySelectorAll('.terminal-portrait-computer[data-state="ready"]')].some((row) =>
    row.querySelector('h2').textContent === 'Workstation' && row.querySelector('.terminal-portrait-row'))`,
    'the refused computer shows terminals after retry');
  assert.equal(await page.eval('controllerShell.admissions'), attempts + 1);
  assert.equal(await page.eval(visible(retry)), false);
});

test('portrait Find terminal returns from the terminal to the focused home search', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  const clear = await emulateTitleBar(page, { overlay: false });
  try { await loadTerminalTool('en', { portrait: true }); }
  finally { await clear(); }
  await page.until(visible('.terminal-portrait-row .list-row'), 'portrait terminal list');
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
  await page.until(visible('[data-portrait-view=terminal] .pane.focused .xterm'), 'terminal open');
  await page.eval("localStorage.setItem('deskway.hwkbd', '1'); document.getElementById('pane-area').focus()");
  await page.until("document.activeElement.matches('.text-box')", 'terminal keyboard focused');
  const { press } = keyboardOf(page);
  await press('ControlLeft', true);
  await press('ShiftLeft', true);
  for (const down of [true, false]) await press('KeyP', down, { key: 'P', windowsVirtualKeyCode: 80 });
  await press('ShiftLeft', false);
  await press('ControlLeft', false);
  await page.until("document.activeElement.matches('[data-portrait-view=home] .terminal-portrait-home input[type=search]:not([hidden])')",
    'home search is open and focused');
  assert.deepEqual(page.errors, []);
});

test('portrait pages keep their layout on rotation and preserve the live terminal when switching layouts', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const view = (name) => '[data-portrait-view="' + name + '"]';
  const openRow = (name) => page.clickText('.terminal-portrait-row .list-row', name);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible(view('home') + ' .terminal-portrait-row'), 'portrait home');
  await page.until('!document.querySelector(".terminal-portrait-controls .dot").hidden', 'activity dot');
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

  await activate(page, '.terminal-portrait-controls button[aria-label="Activity"]');
  await page.until(visible(view('activity')), 'activity');
  await page.until('document.querySelector(".terminal-portrait-scroll").textContent.includes("Confirm the test database")', 'latest activity notice');
  assert.equal(await page.eval(groupedRows), true);
  await capture(page, 'portrait-activity-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-activity-dark');
  await page.eval('controllerShell.theme("light")');
  await activate(page, '.terminal-portrait-controls button[aria-label="Activity"]');
  await openRow('Build');
  await page.until(visible(view('terminal') + ' .pane.focused .xterm'), 'open terminal');
  await page.until('!document.querySelector(".keypad").inert', 'keyboard ready');
  await capture(page, 'portrait-terminal-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-terminal-dark');
  await page.eval('controllerShell.theme("light")');
  const sizes = 'controllerShell.events.filter(([, event]) => event.t === "resize").length';
  const before = await page.eval(sizes);
  await page.until('!document.querySelector(".terminal-portrait-title").classList.contains("shown")', 'title bar hides');
  await capture(page, 'portrait-title-hidden');
  await activate(page, '.terminal-tool > .toolbar-tab');
  await page.until(visible('.terminal-portrait-title.shown'), 'title bar returns');
  assert.equal(await page.eval(sizes), before, 'title visibility does not resize the terminal');

  await activate(page, '.terminal-portrait-identity');
  await page.until(visible(view('overview') + ' .terminal-portrait-picture pre'), 'overview renders the open buffer');
  assert.match(await page.eval('document.querySelector(".terminal-portrait-picture pre").textContent'), /\$ Build/);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-picture > span").length'), 1);
  await activate(page, '.terminal-portrait-overview-footer button.picker');
  assert.equal(await page.clickText('.terminal-portrait-overview-footer .menu-item', 'build-box'), true);
  await page.until('Array.from(document.querySelectorAll(".terminal-portrait-page-dot")).map(dot => dot.getAttribute("aria-label")).join() === "Home"',
    'the second computer’s overview shows its folder group');
  await activate(page, '.terminal-portrait-overview-footer button.picker');
  assert.equal(await page.clickText('.terminal-portrait-overview-footer .menu-item', 'Workstation'), true);
  await capture(page, 'portrait-overview-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-overview-dark');
  await page.eval('controllerShell.theme("light")');
  await page.eval('history.back()');
  await page.until(visible(view('terminal')), 'back from overview');
  await activate(page, '.keypad .kb-expand');
  await page.until(visible('.terminal-tool[data-keyboard-open]'), 'keyboard opens');
  await capture(page, 'portrait-keyboard-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-keyboard-dark');
  await page.eval('controllerShell.theme("light")');
  await page.eval(`(() => {
    const key = document.querySelector('.keypad [data-code="KeyA"]');
    key.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, pointerType: 'touch' }));
    key.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, pointerType: 'touch' }));
  })()`);
  await page.until('controllerShell.keys.includes("a")', 'key reaches terminal');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-tool").hasAttribute("data-keyboard-open")', 'Back hides keyboard');

  await activate(page, '.terminal-tool > .toolbar-tab');
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.until(visible('.terminal-portrait-title .menu:not([hidden])'), 'terminal menu');
  await capture(page, 'portrait-terminal-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-title .menu:not([hidden])")', 'Back hides menu');
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'View files');
  await page.until(visible('.shell-files:not([hidden]) .files-surface'), 'full-screen files');
  await capture(page, 'portrait-files');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".shell-files:not([hidden])")', 'Back hides files');
  await activate(page, '.terminal-tool > .toolbar-tab');
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'Search', { exact: true });
  assert.equal(await page.eval('document.activeElement.matches(".pane .terminal-search input")'), true);
  assert.equal(await page.eval('document.querySelector(".terminal-portrait-title").classList.contains("shown")'), false);
  await activate(page, '.terminal-search button[aria-label=Close]');

  const admissions = await page.eval('controllerShell.admissions');
  const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").length';
  const opened = await page.eval(opens);
  await page.metrics(844, 390, true, 1);
  await page.until(visible(view('terminal') + ' .pane.focused .xterm'), 'wide window keeps portrait');
  await page.metrics(390, 844, true, 1);
  await page.until(visible(view('terminal') + ' .pane.focused .xterm'), 'narrow window keeps portrait');
  assert.equal(await page.eval('controllerShell.admissions'), admissions);
  assert.equal(await page.eval(opens), opened);
  await page.eval('history.back()');
  await page.until(visible(view('home')), 'Back returns to the list');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "close")'), false);

  await page.metrics(844, 390, true, 1);
  assert.equal(await page.eval(visible(view('home'))), true);
  const switchButton = '.terminal-portrait-controls [aria-label="Switch to landscape layout"]';
  assert.equal(await page.eval(`document.querySelector(${lit(switchButton)}).nextElementSibling.ariaLabel`), 'Settings');
  await activate(page, switchButton);
  await page.until(visible('[data-layout="landscape"]'), 'home switch opens landscape');
  await activate(page, '.shell-computer-picker');
  assert.equal(await page.clickText('.shell-picker-menu .menu-item', 'Build'), true);
  await page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal opened in landscape');
  const reopened = await page.eval(opens);
  await page.eval('window.liveTerminal = document.querySelector(".pane.focused .xterm")');
  await page.metrics(390, 844, true, 1);
  assert.equal(await page.eval(visible('[data-layout="landscape"] .pane.focused .xterm')), true);
  await page.eval('document.dispatchEvent(new PointerEvent("pointermove", { pointerType: "touch" }))');
  await activate(page, '.terminal-tool-keyboard');
  await activate(page, '.keypad .kb-action[aria-label="Compose"]');
  const draft = 'keep this draft';
  await page.eval(`(() => {
    const input = document.querySelector('.compose-box textarea');
    input.value = ${lit(draft)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await activate(page, '#gear');
  await page.until(visible('#settings[open] #layout-label'), 'Layout setting');
  assert.equal(await page.eval('document.querySelector("#layout-label-value").textContent'), 'Landscape');
  await capture(page, 'layout-settings');
  await activate(page, '#layout-label + .dropdown > button');
  assert.equal(await page.clickText('#layout-label + .dropdown .menu-item', 'Portrait'), true);
  await page.until(visible(view('terminal') + ' .pane.focused .xterm'), 'settings switch opens the focused terminal in portrait');
  assert.equal(await page.eval('document.querySelector("#layout-label-value").textContent'), 'Portrait');
  assert.equal(await page.eval('document.querySelector(".pane.focused .xterm") === window.liveTerminal'), true);
  assert.equal(await page.eval('document.querySelector(".compose-box:not([hidden]) textarea").value'), draft);
  assert.equal(await page.eval('controllerShell.admissions'), admissions);
  assert.equal(await page.eval(opens), reopened);

  await activate(page, '#layout-label + .dropdown > button');
  assert.equal(await page.clickText('#layout-label + .dropdown .menu-item', 'Landscape'), true);
  await page.eval('document.querySelector("#settings").close()');
  const titleSwitch = '.hbar [aria-label="Switch to portrait layout"]';
  assert.equal(await page.eval(`document.querySelector(${lit(titleSwitch)}).nextElementSibling.id`), 'gear');
  await activate(page, titleSwitch);
  assert.equal(await page.eval('document.querySelector(".pane.focused .xterm") === window.liveTerminal'), true);
  assert.equal(await page.eval(opens), reopened);

  await page.metrics(844, 390, true, 1);
  const beforeReload = await page.eval('performance.timeOrigin');
  await page.send('Page.reload');
  await page.until(`performance.timeOrigin > ${lit(beforeReload)} && ${visible('[data-layout="portrait"]')}`, 'reload keeps portrait in a wide window');
  await loadTerminalTool('en', { portrait: true });
  assert.equal(await page.eval(visible('[data-layout="landscape"]')), true, 'a fresh entry chooses by shape even with stored state');
});

test('portrait forgets cached pictures when their terminal, computer or run is gone', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const tile = '.terminal-portrait-tile[aria-label="Build"]';
  const home = '[data-portrait-view="home"]';
  const open = async (title) => {
    assert.equal(await page.clickText('.terminal-portrait-row .list-row', title), true);
    await page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal buffer drawn');
  };
  const back = async () => { await page.eval('history.back()'); };
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible(home + ' .terminal-portrait-row'), 'portrait home');
  for (const [change, restore] of [
    ['controllerShell.list("first", { omit: 1 })', 'controllerShell.list("first")'],
    ['controllerShell.list("first", { epoch: "other-run" })', 'controllerShell.list("first")'],
    ['controllerShell.present("first", false)', 'controllerShell.present("first", true)'],
  ]) {
    await open('Build');
    await back();
    await page.until(visible(home), 'Back from Build');
    await open('Run tests');
    await activate(page, '.terminal-portrait-identity');
    assert.equal(await page.eval(visible(tile + ' pre')), true, 'the opened terminal has a picture');
    await back();
    await page.until(visible('[data-portrait-view="terminal"]'), 'back from overview');
    await back();
    await page.until(visible(home), 'Back from Run tests');
    await page.eval(change);
    await page.eval(restore);
    await page.until('["Run tests", "Build"].every(title => document.querySelector(".terminal-portrait-scroll").textContent.includes(title))', 'both rows returned');
    await open('Run tests');
    await activate(page, '.terminal-portrait-identity');
    assert.equal(await page.eval(visible(tile)), true);
    assert.equal(await page.eval(visible(tile + ' pre')), false, change);
    await back();
    await page.until(visible('[data-portrait-view="terminal"]'), 'back from overview');
    await back();
    await page.until(visible(home), 'back to portrait home');
  }
});

test('portrait ends the selected terminal after confirmation', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible('.terminal-portrait-row'), 'terminal rows');
  await page.eval('controllerShell.take("first", 1)');
  await page.clickText('.terminal-portrait-row .list-row', 'Build');
  await page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal opens on selection');
  await activate(page, '.terminal-tool > .toolbar-tab');
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  assert.equal(await page.eval(visible('#confirm[open] #confirm-action.danger')), true);
  await activate(page, '#confirm-cancel');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "end-terminal")'), false);
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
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
    await page.until(visible(row), 'terminal rows');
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
    await page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'output drawn with the stale list');
    const opens = () => page.eval('controllerShell.events.filter(([, event]) => event.t === "open" && event.id === 1).map(([, { take, force }]) => [take, force])');
    assert.deepEqual(await opens(), [[true, null]]);
    assert.equal(await page.eval("cardsShown + document.querySelectorAll('dialog[open]').length"), 0);
    await page.eval("cardsWatch.disconnect(); controllerShell.delayLists('first', false); controllerShell.take('first', 1, true)");
    const holder = '.pane.focused .terminal-holder:not([hidden])';
    await page.until(visible(holder), 'the displaced pane shows the holder');
    const words = WEB_TEXTS[lang];
    assert.equal(await page.eval(`document.querySelector(${lit(holder + ' .text')}).textContent`),
      words['terminal.in_use'].replace('{device}', 'Other window'));
    assert.equal(await page.eval(`document.querySelector(${lit(holder + ' button')}).textContent`), words['terminal.continue_here']);
    for (const accept of [false, true]) {
      await activate(page, holder + ' button');
      await page.until(visible('#confirm[open]'), 'typing asks once');
      assert.equal(await page.eval('document.querySelector("#confirm-action").textContent'), words['terminal.use_here']);
      assert.equal(await page.eval('document.querySelector("#confirm-cancel").textContent'), words['common.cancel']);
      await activate(page, accept ? '#confirm-action' : '#confirm-cancel');
      if (!accept) await page.until(visible(holder), 'cancel leaves the pane and holder');
    }
    await page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'forced open draws the terminal');
    assert.equal(await page.eval(visible(holder)), false);
    assert.deepEqual(await opens(), [[true, null], [true, null], [true, null], [true, true]]);
  }
});

test('portrait keeps four attachments and shows the evicted terminal picture on return', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true, example: 'switcher' });
  const rows = '.terminal-portrait-row .list-row';
  const select = async (title) => assert.equal(await page.clickText(rows, title), true);
  const drawn = () => page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal painted');
  const home = async () => {
    await page.eval('history.back()');
    await page.until(visible('[data-portrait-view=home]'), 'back to the terminal list');
  };
  await page.until(visible(rows), 'terminal list');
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
  await page.until(visible(picture), 'last picture stays visible during the open');
  assert.match(await page.eval(`document.querySelector(${lit(picture)}).textContent`), /Run tests/);
  await page.until('controllerShell.events.filter(([, m]) => m.t === "open" && m.id === 22).length === 2', 'evicted terminal opens again');
  await page.eval('controllerShell.delayOutput("first", false)');
  await drawn();
  assert.equal(await page.eval(visible(picture)), false);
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
    if (!await page.eval(visible(title + '.shown'))) await activate(page, '.terminal-tool > .toolbar-tab');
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
  await page.eval(`new Promise((resolve) => setTimeout(resolve, 1650))`);
  assert.equal(await page.eval(visible(title + '.shown')), true);
  await page.eval('history.back()');
  await page.until(`!document.querySelector(${lit(menu + ':not([hidden])')})`, 'Back closes the switcher');
  assert.equal(await page.eval(visible('[data-portrait-view=terminal]')), true);

  await activate(page, button);
  assert.equal(await page.clickText(menu + ' .menu-item', 'Monitor'), true);
  await open('Monitor', [monitor, build, run, review, deploy], ['claude', 'claude', 'codex', 'codex']);
  assert.equal(await page.clickText(menu + ' .menu-item', 'Run tests'), true);
  await open('Run tests', [run, monitor, build, review, deploy], ['codex', 'claude', 'claude', 'codex']);
  assert.equal(await page.eval(`document.querySelector(${lit(menu + ' .terminal-portrait-switch-footer > :first-child')}).className`), 'menu-sep');
  await page.metrics(390, 280, true);
  await page.until(`(() => {
    const list = document.querySelector(${lit(menu)});
    return list.scrollHeight > list.clientHeight;
  })()`, 'switcher scrolls in the reduced viewport');
  const footerTop = `document.querySelector(${lit(menu + ' .terminal-portrait-switch-footer')}).getBoundingClientRect().top`;
  const position = await page.eval(footerTop);
  await page.eval(`document.querySelector(${lit(menu)}).scrollTop = 20`);
  assert.ok(Math.abs(await page.eval(footerTop) - position) <= 1, 'footer stays visible while the list scrolls');
  await page.metrics(390, 844, true);
  assert.equal(await page.clickText(menu + ' .menu-item', 'New terminal'), true);
  await ready('New shell');
  const request = await page.eval("controllerShell.events.findLast(([, event]) => event.t === 'open' && event.new)");
  assert.equal(request[0], 'first');
  assert.equal(request[1].group, 'deskway');
  await activate(page, button);
  await page.eval(`controllerShell.online(${lit('first')}, false)`);
  await page.until(visible(menu + ' .terminal-portrait-switch-footer button:disabled'), 'New terminal unavailable while offline');
  await page.eval('history.back()');
  await page.until(`!document.querySelector(${lit(menu + ':not([hidden])')})`, 'switcher closed');
  await page.eval('history.back()');
  await page.until(visible('[data-portrait-view=home]'), 'Back returns home');
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Check logs'), true);
  await ready('Check logs');
  assert.deepEqual(await page.eval(iconNames), ['shell']);
  assert.equal(await page.eval(`(() => {
    const { width, height } = document.querySelector(${lit(button + ' .tab-icons')}).getBoundingClientRect();
    return width === height;
  })()`), true, 'one terminal has a circular switcher');
  assert.deepEqual(page.errors, []);
});

test('portrait takes compact sizes with a mouse and full ones with a finger, and leads back to landscape', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const sizes = () => page.eval(`['.terminal-portrait-home .page-bar', '.terminal-portrait-group', '.terminal-portrait-controls .btn']
    .map((selector) => document.querySelector(selector).offsetHeight)`);
  for (const [finger, expected] of [[true, [56, 44, 44]], [false, [40, 32, 32]]]) {
    await page.metrics(560, 900, finger);
    await loadTerminalTool('en', { portrait: finger });
    await page.until(visible('.terminal-portrait-row'), 'portrait home');
    assert.deepEqual(await sizes(), expected);
  }
  assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
  await page.until(visible('.terminal-portrait-title.shown'), 'terminal title');
  await activate(page, '.terminal-portrait-title [aria-label="Terminal actions"]');
  assert.equal(await page.clickText('.terminal-portrait-title .menu-item', 'Switch to landscape layout'), true);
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
    await page.until(visible('.terminal-portrait-row'), context + ' home');
    assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
    await page.until(visible('.terminal-portrait-title.shown .terminal-portrait-switch .tab-icon-tile:nth-child(4)'), context + ' stack');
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
    await page.until(visible('.terminal-portrait-row'), 'terminal rows in ' + lang);
    const fits = 'document.documentElement.scrollWidth <= innerWidth && ' +
      '[...document.querySelectorAll(".terminal-tool, .terminal-portrait-scroll, .terminal-portrait-controls, .terminal-portrait-tiles")]' +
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
    await page.clickText('.terminal-portrait-row .list-row', 'Build');
    await page.until(visible('.pane.focused .xterm'), 'terminal in ' + lang);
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
  const find = (title) => page.eval('[...document.querySelectorAll(' + lit(rows) + ')].some(e => e.getClientRects().length && e.getAttribute("aria-label") === ' + lit(title) + ')');
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-computer[data-state=offline]").length'), 1);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-computer[data-state=update]").length'), 1);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-new").length'), 1);
  const disclosure = '.terminal-portrait-disclosure';
  assert.equal(await page.eval(visible(disclosure + '[aria-expanded=true]')), true);
  assert.equal(await find('Build'), true);
  await activate(page, disclosure);
  assert.equal(await find('Build'), false);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible(disclosure + '[aria-expanded=false]'), 'group stays folded after reload');
  assert.equal(await find('Build'), false);
  await activate(page, disclosure);

  await activate(page, '.terminal-portrait-controls button[aria-label=Search]');
  await page.send('Input.insertText', { text: 'check logs' });
  assert.equal(await find('Check logs'), true);
  assert.equal(await find('Build'), false);
  await activate(page, '.terminal-portrait-controls button[aria-label=Search]');
  await activate(page, '.terminal-portrait-controls button[aria-label=Filter]');
  await page.clickText('.terminal-portrait-menu .menu-item', 'State', { exact: true });
  await page.clickText('.terminal-portrait-menu .menu-item', 'Waiting', { exact: true });
  assert.equal(await find('Run tests'), true);
  assert.equal(await find('Build'), true); // A notice marks a working terminal as waiting.
  await activate(page, '.terminal-portrait-controls button[aria-label=Filter]');
  await page.clickText('.terminal-portrait-menu .menu-item', 'State', { exact: true });
  await page.clickText('.terminal-portrait-menu .menu-item', 'All states', { exact: true });

  await page.eval(`(() => {
    const row = [...document.querySelectorAll(${lit(rows)})].find((row) => row.ariaLabel === 'Check logs');
    const center = row.getBoundingClientRect();
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 3,
      clientX: center.left + center.width / 2, clientY: center.top + center.height / 2 }));
  })()`);
  await page.until(visible('.terminal-portrait-row .menu:not([hidden])'), 'held press opens row menu');
  await page.eval('document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3 }))');
  const group = { id: 'ws:logs', name: 'Logs folder', kind: 'workspace' };
  const moved = { id: 1, number: 1, title: 'Check logs', name: '', since: 30, group: group.id, workspace_group: group.id, cwd: '/work/logs', attached: false };
  await page.eval(`window.moving = document.querySelector('.terminal-portrait-row:has(.menu:popover-open)');
    controllerShell.list('second', ${lit({ groups: [group], rows: [moved] })});`);
  await page.until("moving.closest('section')?.querySelector('.terminal-portrait-group').textContent.includes('Logs folder')", 'row moved to its reported folder');
  assert.equal(await page.eval("!!moving.querySelector('.menu:popover-open')"), true);
  await capture(page, 'portrait-row-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-row .menu:not([hidden])")', 'row menu closes');
  await page.eval('controllerShell.list("second")');

  await page.eval('controllerShell.lock("first")');
  await page.until(visible('.terminal-portrait-computer[data-state=locked] input[type=password]'), 'locked computer');
  await capture(page, 'portrait-computer-states');
  await clickSteady(page, `document.querySelector(${lit(rows + '[aria-label="Check logs"]')})`);
  await page.until(visible('.pane.focused .xterm'), 'open on the second computer');
  await page.eval('controllerShell.online("second", false); controllerShell.theme("dark");');
  await page.until(visible('.pane.focused[data-away] .shell-away:not([hidden])'), 'lost connection keeps the last screen');
  await capture(page, 'portrait-reconnecting-dark');
});
