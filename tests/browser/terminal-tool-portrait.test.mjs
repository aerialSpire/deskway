import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch, capture, activate, clickSteady, visible } from './harness.mjs';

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
  await activate(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.until(visible('.terminal-portrait-title .menu:not([hidden])'), 'terminal menu');
  await capture(page, 'portrait-terminal-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-title .menu:not([hidden])")', 'Back hides menu');
  await activate(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'View files');
  await page.until(visible('.shell-files:not([hidden]) .files-surface'), 'full-screen files');
  await capture(page, 'portrait-files');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".shell-files:not([hidden])")', 'Back hides files');
  await activate(page, '.terminal-tool > .toolbar-tab');
  await activate(page, '.terminal-portrait-title [aria-haspopup="menu"]');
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
  await page.until(visible(view('home')), 'Back puts the terminal back');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "close")'), true);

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
    await page.until(visible(home), 'Build is put back');
    await open('Run tests');
    await activate(page, '.terminal-portrait-identity');
    assert.equal(await page.eval(visible(tile + ' pre')), true, 'putting it back keeps the picture');
    await back();
    await page.until(visible('[data-portrait-view="terminal"]'), 'back from overview');
    await back();
    await page.until(visible(home), 'Run tests is put back');
    await page.eval(change);
    await page.eval(restore);
    await page.until('document.querySelector(".terminal-portrait-scroll").textContent.includes("Run tests")', 'list returned');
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

test('portrait shows a taken terminal, takes it, and ends it after confirmation', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible('.terminal-portrait-row'), 'terminal rows');
  await page.eval('controllerShell.take("first", 1)');
  await page.clickText('.terminal-portrait-row .list-row', 'Build');
  await page.until(visible('.pane-taken:not([hidden])'), 'taken overlay');
  assert.match(await page.eval('document.querySelector(".pane-taken").textContent'), /Other window/);
  await activate(page, '.pane-taken button');
  await activate(page, '#confirm-action');
  await page.until('controllerShell.events.some(([, event]) => event.t === "open" && event.take && event.holder_rev === 7)', 'take sends the holder revision');
  await page.until(visible('.pane.focused .xterm'), 'taken terminal opens');
  await activate(page, '.terminal-tool > .toolbar-tab');
  await activate(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  assert.equal(await page.eval(visible('#confirm[open] #confirm-action.danger')), true);
  await activate(page, '#confirm-cancel');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "end-terminal")'), false);
  await activate(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  await page.clickText('#confirm-action', 'End terminal');
  await page.until('controllerShell.events.some(([, event]) => event.t === "end-terminal" && event.id === 1)', 'end reaches the host');
});

test('taking a terminal shows how opening goes before the computer answers', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const portrait of [true, false]) {
    await page.metrics(portrait ? 390 : 1100, portrait ? 844 : 700, portrait, 1);
    await loadTerminalTool('en', { portrait, example: 'timeout' });
    const row = portrait ? '.terminal-portrait-row .list-row' : '.group-sidebar-terminal';
    await page.until(visible(row), 'terminal rows');
    await page.eval('controllerShell.take("first", 1)');
    await page.clickText(row, 'Build');
    const taken = '.pane.focused .pane-taken';
    await page.until(visible(taken + ' button'), 'taken overlay');
    await activate(page, taken + ' button');
    await activate(page, '#confirm-action');
    const state = () => page.eval(`[document.querySelector(${lit(taken)}).hidden, !!document.querySelector('.pane.focused .terminal-opening .spinner')]`);
    assert.deepEqual(await state(), [true, true], 'the confirmation leads straight to the opening notice');
    await page.eval('controllerShell.list("first")');
    assert.deepEqual(await state(), [true, true], 'an older list does not bring the question back');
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
  const moved = { id: 1, title: 'Check logs', name: '', since: 30, group: group.id, workspace_group: group.id, cwd: '/work/logs', attached: false };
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
