import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldPress, dragBy, click, drag, keyboardOf, swipe } from '../browser-input.mjs';
import { centre, hover, LANGS, lit, tap, WEB_TEXTS } from '../e2e/harness.mjs';
import { markHere, openAllComputers, workspaceModes, controlsOf, launch, overlay, capture, settle, clickSteady, activate, pressSidebar, sidebarComputer, present, emulateTitleBar, insets, fromAccountMenu } from './harness.mjs';

async function titleTextCentres(page, selectors) {
  await page.eval('document.fonts.ready.then(() => true)');
  return page.eval(`${lit(selectors)}.map(selector => {
    const walker = document.createTreeWalker(document.querySelector(selector), NodeFilter.SHOW_TEXT);
    let text;
    while ((text = walker.nextNode()) && !text.data.trim()) {}
    const range = document.createRange();
    range.selectNodeContents(text);
    const { top, height } = range.getBoundingClientRect();
    return top + height / 2;
  })`);
}

test("a computer's sidebar heading starts a terminal there, after its password when it is locked", { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('zh-Hans');
  await page.until(present('.pane .xterm'), 'first terminal');
  const heading = sidebarComputer;
  const add = (id) => heading(id) + ' .side-action';
  const tabs = () => page.eval('document.querySelectorAll(".tab").length');
  const opened = (id) => page.eval(`controllerShell.events.filter(([host, event]) => host === ${lit(id)} && event.t === 'open' && event.new).length`);
  const shown = (id) => page.eval(`getComputedStyle(document.querySelector(${lit(heading(id) + ' .side-actions')})).opacity`);
  await hover(page, '#panes');
  assert.equal(await shown('first'), '0');
  await hover(page, heading('first') + ' .side-name');
  assert.equal(await shown('first'), '1');
  await capture(page, 'computer-heading');
  const group = `document.querySelector('#group-sidebar [data-group] .group-sidebar-toggle')`;
  const fold = () => page.eval(`(() => { const toggle = ${group}; toggle.click(); return [toggle.ariaExpanded, toggle.getBoundingClientRect().height > 0]; })()`);
  assert.deepEqual([await fold(), await fold()], [['false', true], ['true', true]], 'a folded group keeps its heading');
  let [count, starts] = [await tabs(), await opened('first')];
  await page.eval(`document.querySelector(${lit(add('first'))}).click()`);
  await page.until(`document.querySelectorAll('.tab').length === ${count + 1}`, 'a tab on the first computer');
  assert.equal(await opened('first'), starts + 1);

  await page.eval('controllerShell.online("second", false)');
  // Offline, a computer keeps only its menu.
  await page.until(`document.querySelector(${lit(add('second'))}).hidden`, 'offline computer cannot start one');
  await page.eval('controllerShell.online("second", true)');
  await page.until(`!document.querySelector(${lit(add('second'))}).hidden`, 'computer is back');
  await page.eval('controllerShell.lock("second")');
  await page.until(`document.querySelector(${lit(heading('second') + ' .side-state')}).textContent !== ''`, 'locked computer says so');
  [count, starts] = [await tabs(), await opened('second')];
  await page.eval(`document.querySelector(${lit(add('second'))}).click()`);
  const field = '.pane.focused .workspace-access:not([hidden]) input[type=password]';
  await page.until(present(field), 'the new tab asks for the password');
  assert.deepEqual([await tabs(), await opened('second')], [count + 1, starts]);
  await page.eval(`(() => { const field = document.querySelector(${lit(field)}); field.value = 'fixture'; field.form.requestSubmit(); })()`);
  await page.until(`controllerShell.events.filter(([host, event]) => host === 'second' && event.t === 'open' && event.new).length === ${starts + 1}`,
    'the terminal starts in the same tab');
  assert.equal(await tabs(), count + 1);
  assert.deepEqual(page.errors, []);
});

test('number shortcuts select the matching terminal on the Shell and controller', { timeout: 60000 }, async (t) => {
  const { page, loadShell, loadTerminalTool } = await launch(t);
  const press = (digit, mac) => page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', ${lit({
    bubbles: true, cancelable: true, code: 'Digit' + digit, key: String(digit),
    ctrlKey: !mac, shiftKey: !mac, metaKey: mac,
  })}))`);
  const number = "document.querySelector('.pane.focused .pane-number')?.textContent";
  const steps = [[2, '#2'], [1, '#1'], [9, '#12'], [3, '#12'], [1, '#1']];
  for (const surface of ['Shell', 'controller']) await t.test(surface, async () => {
    if (surface === 'Shell') {
      const rows = [{ id: 21, number: 2 }, { id: 22, number: 1 }, { id: 23, number: 12 }]
        .map((row) => ({ ...row, attached: true, here: true, group: 'ws:home' }));
      const layout = { selected: '21', waiting: [], tabs: [
        { id: '21', focus: '21', tree: { direction: 'right', ratio: .5, first: '21', second: '22' } },
        { id: '23', focus: '23', tree: '23' },
      ] };
      await loadShell({ width: 1200, height: 800, rows,
        shell: { mac: true, saved: { version: 1, epoch: 'epoch', layout } } });
    } else {
      await page.metrics(1200, 800);
      const clear = await emulateTitleBar(page, { overlay: false });
      try { await loadTerminalTool('en', { example: 'switcher' }); }
      finally { await clear(); }
      await page.until("document.querySelectorAll('#group-sidebar [data-group-terminal]').length === 6", 'both computers listed');
      assert.equal(await page.eval(number), undefined);
      assert.equal(await pressSidebar(page, 'build-box'), true);
      await press(1, false);
      await page.until("document.querySelector('.pane.focused .pane-computer')?.textContent === 'build-box'", 'chosen computer used without focus');
      await activate(page, '#tabs .tab-close');
      await page.until(`${number} === undefined`, 'workspace has no focused terminal');
      await controlsOf(page)('#group-sidebar .computer-filter');
      await controlsOf(page)('.menu:popover-open > [data-filter-choice][role=menuitemcheckbox]');
      await controlsOf(page)('#group-sidebar .computer-filter');
      await page.eval('controllerShell.events.length = 0');
    }
    for (const [digit, expected] of steps) {
      await press(digit, surface === 'Shell');
      await page.until(`${number} === ${lit(expected)}`, `shortcut ${digit} selects ${expected}`);
    }
    if (surface === 'Shell') {
      assert.equal(await page.eval("document.querySelector('#tabs [aria-selected=true]').dataset.tabId"), '21');
    } else {
      const openIds = "controllerShell.events.filter(([, event]) => event.t === 'open').map(([host, event]) => [host, event.id])";
      await page.until(`${openIds}.length === 3`, 'three controller terminals opened');
      assert.deepEqual(await page.eval(openIds), [['first', 21], ['first', 22], ['first', 23]]);
      assert.equal(await pressSidebar(page, 'build-box'), true);
      await press(2, false);
      await page.until(`${number} === '#2'`, 'focused computer takes priority over the chosen one');
      assert.equal(await page.clickText('#group-sidebar [data-group-terminal]', 'Check logs'), true);
      await page.until("document.querySelector('.pane.focused .pane-computer')?.textContent === 'build-box'", 'other computer focused');
      await press(9, false);
      assert.equal(await page.eval(number), '#1');
      assert.equal(await page.eval("document.querySelector('.pane.focused .pane-computer').textContent"), 'build-box');
    }
    assert.deepEqual(page.errors, []);
  });
});

async function findTerminal(kb) {
  await kb.press('ControlLeft', true);
  await kb.press('ShiftLeft', true);
  await kb.key('KeyP', { key: 'P' });
  await kb.press('ShiftLeft', false);
  await kb.press('ControlLeft', false);
}

test('sidebar search keeps focus when the terminal attaches', async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'deferred' });
  await page.until("document.hasFocus() && !!controllerShell.pendingOpen && !!document.querySelector('.pane .terminal-opening')", 'terminal opening');
  await findTerminal(keyboardOf(page));
  const searching = "document.activeElement.matches('.side-search input')";
  await page.until(searching, 'sidebar search focused');
  await page.eval('controllerShell.pendingOpen()');
  await page.until("!document.querySelector('.pane .terminal-opening')", 'terminal attached');
  assert.ok(await page.eval(searching));
});

test('attention reveals a distant terminal with reduced motion', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 720);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await loadTerminalTool('en');
  await page.until(present('.pane .xterm'), 'terminal attached');
  const rows = Array.from({ length: 24 }, (_, i) => ({
    id: i + 1, number: i + 1, title: 'Build ' + (i + 1), group: 'deskway', since: 1, attached: false, name: '',
    status: { plugin: 'Codex', state: 'working', reason: i === 23 ? 'question' : undefined },
  }));
  await page.eval("controllerShell.list('first', {rows:" + lit(rows) + "})");
  const visible = `(() => {
    const row = document.querySelector('#group-sidebar .sidebar-badge[data-tone=warn]')?.closest('.group-sidebar-row');
    const viewport = document.querySelector('#group-sidebar-scroll').getBoundingClientRect();
    return row && row.getBoundingClientRect().bottom <= viewport.bottom + 1;
  })()`;
  await page.until(visible + ' === false', 'question starts below the viewport');
  await activate(page, '.tool-switch .attention-count');
  assert.ok(await page.clickText('.attention-menu:popover-open .menu-item', 'Build 24'));
  await page.until(visible, 'target revealed without changing the sidebar filter');
  assert.equal(await page.eval("document.getAnimations().some(a => a.animationName === 'terminal-locate')"), false);
  assert.deepEqual(page.errors, []);
});

test('attention jumps across computers and follows unread results independently of the sidebar filter', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en');
  await page.until(present('.pane .xterm'), 'terminal attached');
  const count = '.tool-switch .attention-count';
  const rows = [
    { id: 1, title: 'Working', state: 'working' },
    { id: 2, title: 'Finished', state: 'done', unread: true },
    { id: 3, title: 'Failed', state: 'done', reason: 'error', unread: true },
    { id: 4, title: 'Read', state: 'done' },
  ].map(({ id, title, ...status }) => ({ id, title, group: 'deskway', number: id, since: 1, attached: false,
    name: '', closable: true, status: { plugin: 'Builder', ...status } }));
  const publish = async () => page.eval("controllerShell.list('first', {rows:" + lit(rows) + "})");
  await publish();
  await page.eval("controllerShell.list('second', {rows:[{id:1, number:1, group:'ws:home', title:'Approve', status:{state:'waiting',plugin:'Builder'}}]})");
  const badge = "document.querySelector('.tool-switch .attention-count')";
  await page.until(badge + ".textContent === '3' && " + badge + ".dataset.tone === 'warn'", 'three alerts');
  const completed = "Array.from(document.querySelectorAll('#group-sidebar .sidebar-badge[data-tone=ok]'), b => b.hasAttribute('data-read'))";
  await page.until(completed + ".length === 2", 'both finished terminals have a check mark');
  assert.deepEqual(await page.eval(completed), [false, true]);
  rows[0].status.reason = 'question';
  await publish();
  await page.until(badge + ".textContent === '4' && document.querySelectorAll('#group-sidebar .sidebar-badge[data-tone=warn]').length === 2",
    'a question counts even while the terminal is working');
  rows[0].status.reason = undefined;
  await publish();
  await page.until(badge + ".textContent === '3'", 'answer clears just that question');
  await activate(page, '#group-view-mode');
  await activate(page, '#group-sidebar .computer-filter');
  assert.ok(await page.clickText('#group-sidebar .menu:popover-open .menu-item', 'Needs attention'));
  const sections = "Array.from(document.querySelectorAll('#group-sidebar [data-status]'), s => s.dataset.status)";
  await page.until("document.querySelectorAll('#group-sidebar .terminal-row-number').length === 3", 'filtered terminal rows');
  assert.deepEqual(await page.eval(sections), ['waiting', 'error', 'done']);
  const kb = keyboardOf(page);
  await findTerminal(kb);
  await page.until("document.querySelectorAll('[data-results=terminals] .side-press').length === 3", 'search respects the filter');
  await kb.key('Escape');
  await activate(page, count);
  const item = '.attention-menu:popover-open .menu-item';
  await page.until(present(item), 'attention list opens');
  assert.deepEqual(await page.eval("Array.from(document.querySelectorAll('.attention-menu:popover-open bdi'), el => el.textContent)"),
    ['Approve', 'Failed', 'Finished']);
  assert.ok(await page.clickText(item, 'Approve'));
  await page.until("document.querySelector('.pane.focused .pane-computer')?.textContent === 'build-box'", 'jumps to the other computer');
  const locating = "document.getAnimations().filter(a => a.animationName === 'terminal-locate')";
  await page.until(locating + ".length === 2", 'the selected row and pane light up together');
  await page.until(locating + ".length === 0 && !document.querySelector('.locating')", 'the location highlight is removed');
  await publish();
  assert.equal(await page.eval(locating + '.length'), 0, 'a list refresh does not restart the highlight');
  await page.eval("controllerShell.online('second', false)");
  await page.until(badge + ".dataset.tone === 'danger'", 'failure takes priority');
  rows[2].status.unread = false;
  await publish();
  await page.until(badge + ".dataset.tone === 'ok'", 'only unread completion remains');
  rows[1].status.unread = false;
  await publish();
  await page.until(badge + '.hidden', 'no unread results');
  assert.deepEqual(await page.eval(sections), []);
  assert.deepEqual(page.errors, []);
});

test('landscape terminal shortcuts open the search, scroll, select and cycle through waiting computers', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  const clear = await emulateTitleBar(page, { overlay: true });
  try { await loadTerminalTool('en', { example: 'history' }); }
  finally { await clear(); }
  const kb = keyboardOf(page);
  await page.until("document.hasFocus() && parseInt(controllerShell.topLine, 10) > 1000", 'history is open at the bottom');
  const bottom = await page.eval('controllerShell.topLine');
  await kb.press('ControlLeft', true);
  await kb.press('ShiftLeft', true);
  await kb.key('Home');
  const top = await page.eval('controllerShell.topLine');
  assert.notEqual(top, bottom);
  await kb.key('End');
  assert.equal(await page.eval('controllerShell.topLine'), bottom);
  await kb.key('KeyA', { key: 'A' });
  await kb.press('ShiftLeft', false);
  await kb.press('ControlLeft', false);
  assert.equal(await page.eval('controllerShell.historySelected'), true);

  await findTerminal(kb);
  await page.until("document.activeElement.matches('.side-search input')", 'sidebar search focused');
  assert.equal(await page.clickText('.side-results .side-press', 'Workstation', { exact: true }), true);
  const waiting = { plugin: 'Codex', state: 'waiting' };
  const row = (id, title, group, status) => ({ id, title, group, status, number: id, since: 1, name: '', attached: false, closable: true });
  await page.eval(`controllerShell.list('first', { rows: ${lit([
    { ...row(1, 'Build', 'deskway'), notice: { text: 'Finished', at: 1 } }, row(2, 'Run tests', 'deskway', waiting),
  ])} }); controllerShell.list('second', { rows: ${lit([row(1, 'Check logs', 'ws:home', waiting)])} });`);
  await page.until(`[...document.querySelectorAll('#group-sidebar .terminal-row-status-text')]
    .filter(label => label.textContent === 'Waiting').length === 2`, 'both waiting terminals listed');
  const focus = (host, number) => `document.querySelector('.pane.focused .pane-computer')?.textContent === ${lit(host)}
    && document.querySelector('.pane.focused .pane-number')?.textContent === ${lit(number)}`;
  for (const [host, number] of [['Workstation', '#2'], ['build-box', '#1'], ['Workstation', '#2']]) {
    await kb.press('AltLeft', true);
    await kb.press('ShiftLeft', true);
    await kb.key('KeyJ', { key: 'J' });
    await kb.press('ShiftLeft', false);
    await kb.press('AltLeft', false);
    await page.until(focus(host, number), `${host} ${number} selected in sidebar order`);
  }
  await activate(page, '#group-view-mode');
  const sections = `Array.from(document.querySelectorAll('#group-sidebar [data-status]'), section =>
    [section.dataset.status, Array.from(section.querySelectorAll('.terminal-row-number'), el => el.textContent)])`;
  assert.deepEqual(await page.eval(sections), [
    ['waiting', ['#2 · Workstation', '#1 · build-box']], ['notice', ['#1 · Workstation']],
  ]);
  assert.equal(await page.eval(`(() => {
    const number = document.querySelector('#group-sidebar [data-status=waiting] .terminal-row-number');
    const original = number.textContent;
    number.textContent = original.repeat(10);
    const fits = number.scrollWidth > number.clientWidth && number.previousElementSibling.clientWidth > 0;
    number.textContent = original;
    return fits;
  })()`), true, 'long computer names truncate without hiding the terminal title');
  await kb.press('AltLeft', true);
  await kb.press('ShiftLeft', true);
  await kb.key('KeyJ', { key: 'J' });
  await kb.press('ShiftLeft', false);
  await kb.press('AltLeft', false);
  await page.until(focus('build-box', '#1'), 'next waiting terminal in global status order');
  await page.eval('controllerShell.workspaceAccess("second", "no_user_session")');
  await page.until(present('.pane.focused .workspace-access:not([hidden]) [data-i18n="workspace.no_user_session"]'), 'blocked pane explains unavailable user session');
  await page.until('document.querySelectorAll("#group-sidebar [data-status=waiting] .terminal-row-number").length === 1', 'blocked terminal leaves status view');
  assert.deepEqual(await page.eval(sections), [['waiting', ['#2 · Workstation']], ['notice', ['#1 · Workstation']]]);
  await page.eval('controllerShell.workspaceAccess("second")');
  await page.until('!document.querySelector(".pane.focused .workspace-access:not([hidden])") && document.querySelectorAll("#group-sidebar [data-status=waiting] .terminal-row-number").length === 2', 'session recovery restores the terminal and clears the refusal');
  await page.eval('controllerShell.online("second", false)');
  await page.until('document.querySelectorAll("#group-sidebar [data-status=waiting] .terminal-row-number").length === 1', 'offline terminal leaves status view');
  assert.deepEqual(await page.eval(sections), [['waiting', ['#2 · Workstation']], ['notice', ['#1 · Workstation']]]);
  const computers = 'document.querySelectorAll("#group-sidebar .side-row[data-computer]").length';
  assert.equal(await page.eval(computers), 0, 'offline computers never trail the status sections');
  await page.eval("controllerShell.list('first', { rows: [] })");
  await page.until('!document.querySelector("#group-sidebar [data-status]")', 'no live terminals');
  assert.equal(await page.eval(computers), 0, 'an empty status view has no computer headings');
  await activate(page, '#group-sidebar .side-status-empty button');
  await page.until(present(sidebarComputer('first') + ' .side-action'), 'empty computer can start a terminal in group view');
  assert.equal(await page.eval(computers), 3);
  assert.deepEqual(page.errors, []);
});

test('terminal tool keeps other computers visible, preserves disconnected panes, opens Files, and releases on close', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const clickText = (selector, text) => page.clickText(selector, text.trim());
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'first free terminal');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 1);
  assert.equal(await page.eval('document.querySelector(".tab-title > small").textContent'), 'deskway');
  assert.equal(await page.eval('document.querySelector(".pane-computer").textContent'), 'Workstation');
  const disclosure = '#group-sidebar .group-sidebar-toggle[aria-label=Deskway]';
  assert.equal(await page.eval(present(disclosure + '[aria-expanded=true]')), true);
  await activate(page, disclosure);
  await loadTerminalTool();
  await page.until(present(disclosure + '[aria-expanded=false]'), 'sidebar group stays folded after reload');
  await activate(page, disclosure);
  await capture(page, 'first-terminal');

  // Find terminal searches the sidebar while it is open (else it opens the picker): wait for it, and for the keyboard.
  await page.until("document.hasFocus() && !document.querySelector('#group-sidebar').classList.contains('sidebar-compact')", 'the open sidebar');
  const kb = keyboardOf(page);
  await findTerminal(kb);
  await page.until('document.activeElement.matches(".side-search input")', 'search field focus');
  await page.send('Input.insertText', { text: 'Check logs' });
  await capture(page, 'search');
  for (const key of ['ArrowDown', 'Enter']) {
    await kb.key(key);
    // The lists change about once a second: the result under the keyboard stays chosen.
    if (key === 'ArrowDown') await page.eval("controllerShell.online('second', true)");
  }
  // Opening it connects to the second computer first: allow for a loaded machine.
  await page.until('document.querySelectorAll(".tab").length === 2', 'second computer terminal', 20000);
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".tab")].map((tab) => JSON.parse(tab.dataset.tabId).filter((_, i) => i !== 1))'),
    [['first', 1], ['second', 1]]);
  await page.until(present('.pane .xterm'), 'second emulator');
  assert.equal(await pressSidebar(page, 'build-box'), true);
  assert.equal(await page.eval('document.querySelectorAll("#group-sidebar [data-group-terminal]").length'), 3);
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 2);

  const paneId = await page.eval('document.querySelector(".pane").dataset.paneId');
  await page.eval('controllerShell.online("second", false)');
  await page.until(present('.pane[data-away] .emulator'), 'lost workspace keeps the terminal usable');
  assert.equal(await page.eval('document.querySelector(".pane .emulator").inert'), false);
  assert.equal(await page.eval('document.querySelector(".pane .emulator .xterm") !== null'), true);
  await capture(page, 'away');
  await page.eval('controllerShell.online("second", true)');
  await page.until('document.querySelector(".pane").dataset.paneId === ' + lit(paneId) +
    ' && !document.querySelector(".pane").hasAttribute("data-away")', 'returned workspace');

  await page.eval('controllerShell.lock("second")');
  await page.until(present('.workspace-access:not([hidden]) input'), 'locked workspace');
  await capture(page, 'locked');
  await page.eval('const field = document.querySelector(".workspace-access input"); field.value = "fixture"; field.form.requestSubmit()');
  await page.until('!document.querySelector(".workspace-access:not([hidden])")', 'unlocked workspace');
  assert.equal(await page.eval('controllerShell.events.filter(([, m]) => m.t === "workspace-unlock").map(([pc]) => pc).join()'), 'second');

  await activate(page, '.pane [data-pane-action="pane_more"]');
  await capture(page, 'pane-menu');
  assert.equal(await clickText('.menu:not([hidden]) .menu-item', 'View files'), true);
  await page.until('document.querySelector(".workspace-layer:not([hidden]) .files-list")?.textContent.includes("README.md") && ' +
    'controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "list" && m.path?.at(-1) === btoa("deskway"))',
    'files in the working directory');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "resolve-terminal-path").map(([pc, m]) => [pc, m.id, m.text])'),
    [['second', 1, '.']]);
  // In the layer over the terminals: the folder, and the computer and path it is in.
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".workspace-layer .layer-title > *")].map((part) => part.textContent)'),
    ['deskway', 'build-box · /projects/deskway']);
  await capture(page, 'files');
  await page.eval(`(async () => {
    const { FileTransfers } = await import('/js/session/file-transfers.js');
    const recover = FileTransfers.prototype.recover;
    window.recoveries = [];
    FileTransfers.prototype.recover = function (options) {
      recoveries.push([!!options?.managerReplaced, !!this.channel]);
      return recover.call(this, options);
    };
    controllerShell.closeChannel('second', 'file-manager');
  })()`);
  assert.deepEqual(await page.eval('recoveries'), []);
  await page.eval(`navigator.clipboard.writeText = async () => { throw new DOMException('Write refused', 'NotAllowedError'); };
    controllerShell.sendOffer('second', ['old.txt', 'other.txt']); controllerShell.output('second', '\\x1b]52;c;' + btoa('old clipboard') + '\\x07');`);
  await page.until(present('.terminal-send-note'), 'old file offer');
  await page.until(present('.pane-terminal-notes .clip-note'), 'clipboard card in the sending pane');
  await page.eval(`(async () => {
    const { FileManager } = await import('/js/session/file-manager.js');
    const request = FileManager.prototype.request;
    FileManager.prototype.request = function (type, fields, ...rest) {
      if (type === 'resolve-terminal-path' && fields.text === 'old.txt') {
        return new Promise((resolve) => { window.finishOffer = resolve; });
      }
      return request.call(this, type, fields, ...rest);
    };
    document.querySelector('.terminal-send-note button').click();
    controllerShell.sendOffer('second', ['untouched.txt']);
  })()`);
  await page.until(present('.terminal-send-note'), 'another old offer');
  await page.eval('controllerShell.online("second", false); controllerShell.online("second", true);');
  await page.until('!document.querySelector(".pane")?.hasAttribute("data-away")', 'replacement workspace');
  assert.deepEqual(await page.eval('recoveries.filter(([replaced]) => replaced)'), [[true, false]]);
  assert.equal(await page.eval('!!document.querySelector(".terminal-send-note, .clip-note")'), false);
  await page.eval(`finishOffer({ dir: { path: [], stamp: 'old' }, row: { entry: { name: btoa('old.txt'), size: 0 }, stamp: 'old' } });`);
  assert.equal(await page.eval('controllerShell.events.some(([, m]) => m.t === "download")'), false);
  await activate(page, '.workspace-layer .layer-bar button[aria-label="Close"]');
  assert.equal(await page.eval('document.querySelector(".workspace-layer").hidden'), true);

  await activate(page, '.tab[aria-selected="true"] .tab-close');
  await page.until('document.querySelectorAll(".tab").length === 1', 'tab released');
  assert.equal(await page.eval('controllerShell.events.some(([, m]) => m.t === "end-terminal" || m.t === "terminate")'), false);
  assert.equal(await page.eval('controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "close")'), true);
  await activate(page, sidebarComputer('second') + ' + .computer-body .group-sidebar-row .terminal-actions button');
  assert.equal(await clickText('.menu:not([hidden]) .menu-item', 'End terminal'), true);
  assert.equal(await page.eval(present('#confirm[open] #confirm-action.danger')), true);
  await activate(page, '#confirm-action');
  await page.until('document.querySelectorAll("#group-sidebar [data-group-terminal]").length === 2', 'only the second computer’s terminal ended');
  assert.equal(await page.eval('controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "end-terminal" && m.id === 1)'), true);
  await activate(page, '.pane [data-pane-action="right"]');
  await page.until('document.querySelectorAll("#panes .xterm").length === 2', 'split on the scoped computer');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "open" && m.new).map(([pc]) => pc)'), ['second']);
  await capture(page, 'split');
  await activate(page, '.app-bar-settings');
  await page.until('document.querySelectorAll("[id^=shell-choice-][id$=-value]").length === 2 && ' +
    'document.querySelector("[id^=shell-choice-][id$=-value]").textContent === "PowerShell"', 'per-computer shell settings');
  await capture(page, 'settings');
  await loadTerminalTool('en', { allHeld: true });
  await page.until(present('.shell-empty:not([hidden], :disabled)'), 'empty workspace with a New terminal button');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 0);
  await capture(page, 'empty');
  await activate(page, '.shell-empty');
  assert.equal(await page.clickText('#terminal-computer-dialog[open] .list-row', 'Workstation'), true);
  await page.until(present('.pane .xterm'), 'new terminal from an empty workspace');
  assert.deepEqual(page.errors, []);
});

test('new terminal offers online computers without a live session and connects only the chosen one', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "localStorage.setItem('deskway.connected.fixture', JSON.stringify({ second: { keep: false } }))",
  });
  await loadTerminalTool();
  await page.until(present('.pane.focused .xterm'), 'first computer ready');
  await page.eval("controllerShell.online('offline', true)");
  await activate(page, '#group-view-mode');
  await activate(page, '#add');
  const rows = '#terminal-computer-dialog[open] .list-row';
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll(${lit(rows + ' .list-name')}), el => el.textContent)`),
    ['Workstation', 'build-box', 'Backup computer']);
  assert.equal(await page.eval("import('/js/session/computers.js').then(m => m.pageComputers.link('second').status.state)"), 'idle');
  assert.equal(await page.clickText(rows, 'build-box'), true);
  await page.until("controllerShell.events.some(([id, m]) => id === 'second' && m.t === 'open' && m.new)", 'on-demand terminal opened');
  assert.deepEqual(page.errors, []);
});

test('all-computers actions choose a ready destination for tabs, splits and groups', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const dialog = '#terminal-computer-dialog[open]';
  const rows = dialog + ' .list-row';
  const ready = 'document.querySelectorAll("#group-sidebar [data-group-terminal]").length >= 3';
  const opens = 'controllerShell.events.filter(([, m]) => m.t === "open" && m.new)';
  const choose = async (name) => assert.equal(await page.clickText(rows, name), true);
  const { press, key } = keyboardOf(page);
  await page.metrics(1280, 800);
  const clear = await emulateTitleBar(page, { overlay: true });
  await loadTerminalTool();
  await clear();
  await page.until(ready, 'both computers listed');
  await page.until(present('.pane.focused .xterm'), 'focused terminal');

  await activate(page, '#add');
  assert.equal(await page.eval(`document.querySelectorAll(${lit(rows)}).length`), 2);
  assert.match(await page.eval('document.activeElement.textContent'), /Workstation/);
  assert.equal(await page.eval(`!!document.querySelector(${lit(dialog + ' .list-end')})`), false);
  await activate(page, '#add');
  assert.equal(await page.eval(`document.querySelectorAll(${lit(dialog)}).length`), 1);
  await key('Escape');
  await page.until('!(' + present(dialog) + ')', 'Escape dismisses the choice');
  assert.equal(await page.eval(opens + '.length'), 0);

  await activate(page, '#add');
  // The keys go to the choice once it has the focus.
  await page.until(`!!document.activeElement?.closest(${lit(dialog)})`, 'the choice takes the focus');
  await key('ArrowDown');
  assert.match(await page.eval('document.activeElement.textContent'), /build-box/);
  await key('ArrowUp');
  assert.match(await page.eval('document.activeElement.textContent'), /Workstation/);
  await key('ArrowDown');
  await key('Enter');
  await page.until(`${opens}.length === 1 && document.querySelectorAll('.tab').length === 2`, 'new tab on build-box');
  assert.equal(await page.eval(`${opens}[0][0]`), 'second');
  await page.until(present('.pane.focused [data-pane-action=right]'), 'split control');

  await activate(page, '.pane.focused [data-pane-action=right]');
  assert.match(await page.eval('document.activeElement.textContent'), /build-box/);
  await choose('Workstation');
  await page.until(`${opens}.length === 2 && document.querySelectorAll('#panes .xterm').length === 2`, 'split across computers');
  assert.deepEqual(await page.eval(`${opens}.map(([pc]) => pc)`), ['second', 'first']);

  await page.eval(`[...document.querySelectorAll('#group-sidebar [data-group]')].find((section) =>
    JSON.parse(section.dataset.group)[0] === 'second').querySelector('[aria-label="New terminal in group"]').click()`);
  await page.until(`${opens}.length === 3`, 'group add goes directly to its computer');
  assert.equal(await page.eval(present(dialog)), false);
  assert.deepEqual(await page.eval(`${opens}[2].map((value) => typeof value === 'string' ? value : value.group)`), ['second', 'ws:home']);
  await page.until(present('.pane.focused .xterm'), 'group terminal opened');

  await activate(page, '#group-create');
  assert.equal(await page.eval(`document.querySelector(${lit(dialog + ' h2')}).textContent`), 'New group');
  await choose('Workstation');
  await page.until(present('#group-name-dialog[open]'), 'chosen computer asks for a group name');
  await page.send('Input.insertText', { text: 'Release' });
  await activate(page, '#group-name-confirm');
  const group = 'controllerShell.events.find(([, m]) => m.t === "terminal-group" && m.op.kind === "create")';
  await page.until(`!!${group}`, 'group is sent to the chosen computer');
  assert.equal(await page.eval(`${group}[0]`), 'first');

  await press('ControlLeft', true);
  await press('ShiftLeft', true);
  await key('KeyT', { key: 'T', windowsVirtualKeyCode: 84 });
  await press('ShiftLeft', false);
  await press('ControlLeft', false);
  await page.until(present(dialog), 'new tab shortcut asks');
  await page.eval(`controllerShell.online('first', false)`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(rows + ' .list-name')})].map((name) => name.textContent)`), ['build-box']);
  await activate(page, dialog + ' .dialog-actions button');
  await page.until('!(' + present(dialog) + ')', 'Cancel dismisses the choice');
  assert.equal(await page.eval(opens + '.length'), 3);
  await page.eval(`controllerShell.online('first', true)`);
  await page.until('!document.querySelector("#group-sidebar [data-computer-heading=first] small")', 'Workstation returns');

  await activate(page, '#add');
  await page.eval(`[...document.querySelectorAll(${lit(rows)})].find((row) => row.textContent.includes('Workstation')).click();
    controllerShell.online('first', false)`);
  await page.until(`[...document.querySelectorAll('.toasts > .toast')].some((toast) => toast.textContent.includes('Could not start the terminal'))`, 'lost computer notice');
  assert.equal(await page.eval(opens + '.length'), 3);
  await activate(page, '#add');
  await page.until(`${opens}.length === 4`, 'one ready computer opens directly');
  assert.equal(await page.eval(present(dialog)), false);
  assert.equal(await page.eval(`${opens}[3][0]`), 'second');
  assert.deepEqual(page.errors, []);
});

test('the computer choice fits at 360 px in all languages and accepts a touch answer', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const dialog = '#terminal-computer-dialog[open]';
  for (const lang of LANGS) {
    const allHeld = lang === 'en';
    await page.metrics(920, 640);
    await loadTerminalTool(lang, { allHeld });
    await page.until('document.querySelectorAll("#group-sidebar [data-group-terminal]").length >= 3', 'both computers listed');
    if (!allHeld) await page.until(present('.pane.focused .xterm'), 'focused terminal');
    await activate(page, allHeld ? '.shell-empty' : '#add');
    await page.until(present(dialog), 'computer choice opens');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(dialog + ' .list-icon')})].map((tile) => {
      const [outer, inner] = [tile, tile.firstElementChild].map((el) => el.getBoundingClientRect());
      return outer.top + outer.height / 2 === inner.top + inner.height / 2;
    })`), [true, true], 'each picture sits in the middle of its tile');
    await page.metrics(360, 760, true);
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    assert.equal(await page.eval('document.querySelector(".terminal-tool").dataset.layout'), 'landscape');
    assert.equal(await page.eval(`document.querySelector(${lit(dialog + ' p')}).textContent`), WEB_TEXTS[lang]['terminal.chooseComputer']);
    const row = dialog + ' .list-row:first-child';
    const sizes = await page.eval(`(() => {
      const dialog = document.querySelector(${lit(dialog)});
      const { left, right } = dialog.getBoundingClientRect();
      return [left >= 0 && right <= 360 && dialog.scrollWidth <= dialog.clientWidth,
        Math.min(...[...dialog.querySelectorAll('.list-row')].map((row) => row.getBoundingClientRect().height))];
    })()`);
    assert.equal(sizes[0], true);
    assert.ok(sizes[1] >= 44);
    await tap(page, await centre(page, row));
    await page.until('controllerShell.events.some(([pc, m]) => pc === "first" && m.t === "open" && m.new)', 'tapped computer opens a terminal');
    assert.equal(await page.eval(present('[data-layout="landscape"] .pane.focused')), true);
    assert.equal(await page.eval(present(dialog)), false);
    assert.deepEqual(page.errors, []);
  }
});

test('terminal title bars fit in tabs and narrow app windows', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const [lang, dark, width, overlay] of [['en', false, 1280, false], ['en', true, 900, true], ['zh-Hant', false, 900, true]]) {
    const height = width === 1280 ? 800 : 600;
    const mode = overlay ? 'window-controls-overlay' : 'browser';
    await page.metrics(width, height);
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] });
    const clear = await emulateTitleBar(page, { overlay });
    await loadTerminalTool(lang);
    await clear();
    await insets(page, { right: 232, height: 32 });
    assert.equal(await page.eval('document.querySelector(".tab-title").textContent'), overlay ? 'Workstation #1' : 'Build deskway');
    await page.until(present('.pane .xterm'), 'terminal ready');
    assert.equal(await page.eval('document.documentElement.dataset.window'), overlay ? 'caption' : 'page', mode);
    assert.equal(await page.eval('document.documentElement.scrollWidth'), width, mode);
    const [word, title] = await titleTextCentres(page, ['.app-bar-word', '.tab-title']);
    assert.ok(Math.abs(title - (word + 1)) <= 1, `${mode} text centres ${word}, ${title}`);
    if (overlay) assert.ok(Math.abs(word - 20) <= 1 && Math.abs(title - 21) <= 1);
    assert.deepEqual(await page.eval(`(() => {
      const tab = document.querySelector('.tab[aria-selected=true]');
      const middle = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      return ['.tab-icons', '.tab-title', '.tab-close'].map(s => Math.round(middle(tab.querySelector(s)) - middle(tab)));
    })()`), [1, 1, 0], 'the icon and title share the optical offset, the close button stays centered');
    const [computer, shell] = await page.eval(`['.pane-computer', '.pane-shell'].map((selector) => {
      const el = document.querySelector(selector);
      const { fontSize, backgroundColor } = getComputedStyle(el);
      return [el.offsetHeight, fontSize, backgroundColor];
    })`);
    assert.deepEqual(computer, shell, 'the computer and shell tags share one box');
    if (overlay) {
      assert.ok(await page.eval('document.querySelector(".app-bar-settings").getBoundingClientRect().right <= ' + lit(width - 232)));
      assert.equal(await page.eval('document.querySelector(".app-bar").offsetHeight'), 40);
    }
    await capture(page, ['layout', mode, lang, dark ? 'dark' : 'light', width].join('-'));

    assert.equal(await page.eval('document.documentElement.scrollWidth'), width);
    assert.deepEqual(page.errors, []);
  }
});

test('macOS overlay aligns the terminal controls with the titlebar area', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  for (const dark of [false, true]) {
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] });
    const clear = await emulateTitleBar(page, { overlay: true, mac: true });
    await loadTerminalTool();
    await clear();
    await insets(page, { x: 82, right: 78, height: 38 });
    await page.until(present('.pane .xterm'), 'terminal ready');
    const [title] = await titleTextCentres(page, ['.tab-title']);
    assert.ok(Math.abs(title - (19 + 1)) <= 1, `macOS overlay title centre ${title}`);
    assert.equal(await page.eval('document.querySelector(".app-bar > .shell-caption-line").offsetHeight'), 0);
    assert.ok(await page.eval('document.querySelector(".app-bar-brand").getBoundingClientRect().left >= 82'));
    await capture(page, 'layout-mac-overlay-' + (dark ? 'dark' : 'light'));
  }
});

test('installed portrait lists share the draggable app bar and leaves keep their own controls', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const width = 590;
  for (const mac of [false, true]) {
    const x = mac ? 82 : 0, right = mac ? 0 : 144, height = mac ? 38 : 32;
    await page.metrics(width, 800);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const clear = await emulateTitleBar(page, { overlay: true, mac });
    await loadTerminalTool('en', { portrait: true, touch: false });
    await clear();
    await insets(page, { x, right, height });
    const home = '.app-bar';
    const terminal = '.terminal-portrait-title';
    async function checkHeader(selector, appBar = false) {
      const result = await page.eval(`(() => {
        const head = document.querySelector(${lit(selector)});
        const region = el => getComputedStyle(el).getPropertyValue('app-region');
        const children = [...head.querySelectorAll('button')].filter(el => el.getClientRects().length);
        const bounds = head.getBoundingClientRect();
        return [bounds.height, children.every(el => {
          const box = el.getBoundingClientRect();
          return box.left >= ${lit(x)} && box.right <= ${lit(width - right)};
        }), ${lit(appBar)} ? region(head) === 'drag' && children.every(el => region(el) === 'no-drag')
          : document.querySelector('.app-bar').hidden];
      })()`);
      assert.deepEqual(result, [40, true, true], selector);
    }
    await checkHeader(home, true);
    // Another tool's list shares the bar, with its own heading below it.
    await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: 'files' }))`);
    await page.until(present('.terminal-tool[data-tool=files] .workspace-heading'), 'the files heading');
    await checkHeader(home, true);
    assert.ok(await page.eval(`document.querySelector('.workspace-heading').getBoundingClientRect().top >=
      document.querySelector('.app-bar').getBoundingClientRect().bottom`));
    await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: 'terminal' }))`);
    await page.until(present('.terminal-portrait-row .list-row'), 'portrait home rows');
    assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Build'), true);
    await page.until(present(terminal), 'terminal title');
    await checkHeader(terminal);
    await activate(page, '.terminal-portrait-identity');
    await checkHeader('.terminal-portrait-overview > header');
    await activate(page, '.terminal-portrait-overview .title-back');
    await activate(page, terminal + ' [aria-label="Terminal actions"]');
    assert.equal(await page.clickText(terminal + ' .menu-item', 'View files'), true);
    await checkHeader('.workspace-layer > .layer-bar');
    await activate(page, '.workspace-layer .layer-bar button[aria-label="Close"]');
    await checkHeader(terminal);
    assert.deepEqual(page.errors, []);
  }
});

// The home page draws itself again as its computers change: an open tools menu stays open on the new bar.
test('the home page keeps its tools menu open while it redraws', { timeout: 30000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 800, true, 1);
  await loadControllerWindows();
  await activate(page, '.app-bar-capsule .tool-menu');
  await page.until(present('.tool-menu-list:not([hidden])'), 'the tools menu');
  await page.eval(`import('/js/frames/app/state.js').then(({ render }) => { render(); render(); })`);
  await settle(page);
  assert.equal(await page.eval(present('.tool-menu-list:not([hidden])')), true, 'still open after the redraws');
  // The capsule keeps all destinations while the page redraws.
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.tool-menu-list:not([hidden]) .menu-item')].map((item) => item.querySelector('.menu-item-label').textContent)`),
    ['Devices', 'Terminal', 'Desktop', 'Files']);
  assert.deepEqual(page.errors, []);
});

test('the home page opens the terminals in place, its capsule fitting portrait', { timeout: 30000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 800);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.open = () => { throw new Error("opened a window"); };' });
  await loadControllerWindows();
  await capture(page, 'computers-landscape');
  // Measured with the brand's own face: before it loads the word is narrower.
  const lead = () => page.eval(`document.fonts.ready.then(() => [...document.querySelectorAll('.app-bar-brand, .tool-switch')].map((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return [left, top, width, height];
  }))`);
  const home = await lead();
  await activate(page, '.tool-switch [data-tool=terminal]');
  await page.until(present('.terminal-tool:not([hidden]) .pane .xterm'), 'the terminals in this page');
  const [brand, picker] = await lead();
  assert.deepEqual(brand, home[0]);
  assert.ok(picker[0] + picker[2] <= await page.eval("document.querySelector('#group-sidebar').offsetWidth"));
  await activate(page, '.app-bar-brand');
  await page.until(present('[data-page="list"]'), 'the brand goes home');
  await page.metrics(390, 844, true);
  assert.ok(await fromAccountMenu(page, 'Switch to portrait layout'));
  assert.equal(await page.eval('document.documentElement.scrollWidth'), 390);
  // Portrait merges the brand and tool controls.
  const shown = (selector) => `!!document.querySelector(${lit(selector)})?.getClientRects().length`;
  await page.until(shown('.app-bar-capsule .tool-menu'), 'one capsule in portrait');
  assert.equal(await page.eval(shown('.app-bar-brand')), false);
  assert.equal(await page.eval(shown('.app-bar .tool-switch')), false);
  assert.equal(await page.eval(shown('.app-bar-account')), true);
  await activate(page, '.app-bar-capsule .tool-menu');
  assert.equal(await page.clickText('.tool-menu-list:popover-open .menu-item', 'Terminal'), true);
  await page.until(present('.terminal-tool:not([hidden])'), 'the terminals from the capsule');
  await activate(page, '.tool-menu-icon img');
  assert.equal(await page.clickText('.tool-menu-list:popover-open .menu-item', 'Devices'), true);
  await page.until(present('[data-page=list]'), 'back home');
  await capture(page, 'computers-portrait');
  assert.deepEqual(page.errors, []);
});

test('returning to Terminal measures the visible strip before showing overflow', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await emulateTitleBar(page, { overlay: true });
  await page.metrics(2880, 800, false, 1.5);
  await loadTerminalTool('en', { example: 'restored' });
  await insets(page, { right: 232, height: 32 });
  const press = controlsOf(page);
  const check = async over => {
    await settle(page);
    assert.deepEqual(await page.eval(`(() => {
      const strip = document.getElementById('tabs');
      return [strip.scrollWidth > strip.clientWidth, strip.parentElement.hasAttribute('data-after'),
        !document.getElementById('tab-picker').hidden];
    })()`), [over, over, over]);
  };
  await settle(page);
  // Measure the strip with both the restored tabs and the Files overview.
  await press('.tool-switch [data-tool=files]');
  await page.until(present('.resource-body .drives'), 'Files tab');
  await press('.tool-switch [data-tool=terminal]');
  await settle(page);
  // Leave less spare room than the list button needs when coming back from a narrow window.
  const justFits = await page.eval(`Math.ceil(innerWidth - document.querySelector('.app-bar-drag').offsetWidth + 20)`);
  for (const width of [2880, 1200, justFits]) {
    await page.metrics(width, 800, false, 1.5);
    await press('.tool-switch [data-tool=files]');
    await page.until(present('.terminal-tool[data-tool=files] #group-sidebar'), 'Files navigation');
    await settle(page);
    await press('.tool-switch [data-tool=terminal]');
    await page.until(present('#tabs .tab'), 'tabs restored');
    await check(width === 1200);
  }
});

test('landscape touch opens the system input from the terminal, without a title bar button', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(844, 390, true, 1);
  await loadTerminalTool('en', { touch: true });
  const screen = '.pane.focused .emulator:not(.unrendered) .xterm-screen';
  await page.until(present(screen), 'focused landscape terminal');
  assert.equal(await page.eval("!!document.querySelector('.app-bar-slot .terminal-tool-keyboard')"), false);
  const at = await centre(page, screen);
  await swipe(page, at, [0, -6], 5);
  assert.equal(await page.eval("!!document.querySelector('.keypad:not(.collapsed)')"), false);
  await tap(page, at);
  await page.until("document.activeElement.matches('.keypad.ime .typer')", 'system input focused');
  await page.send('Input.insertText', { text: '文件' });
  await page.until("controllerShell.keys.join('').includes('文件')", 'terminal receives the text');
  await page.eval('document.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse" }))');
  await page.until('!document.querySelector(".keypad")', 'mouse layout returns');
});

test('taking back an unfocused split pane asks before interrupting recent input', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'restored' });
  await page.until(present('.pane.focused .xterm'), 'first terminal');
  await activate(page, '.pane.focused [data-pane-action=right]');
  const choices = '#terminal-computer-dialog[open] .list-row';
  await page.until(present(choices), 'split destination');
  assert.ok(await page.clickText(choices, 'Workstation'));
  await page.until('document.querySelectorAll("#panes .xterm").length === 2', 'second pane focused');
  await page.eval("controllerShell.take('first', 1, true)");
  const button = '.pane:not(.focused) .terminal-holder:not([hidden]) button';
  await page.until(present(button), 'other device holds the first pane');
  await click(page, await centre(page, button));
  await page.until(present('#confirm[open]'), 'one click prompts for takeover');
  assert.ok(await page.eval(present('.pane.focused .terminal-holder:not([hidden])')));
  await page.eval("controllerShell.delayOutput('first', true)");
  await activate(page, '#confirm-action');
  await page.until("controllerShell.attached.includes(1)", 'takeover accepted');
  assert.ok(await page.eval(present('.pane.focused:not([data-held]) .terminal-opening')));
  await page.eval("controllerShell.delayOutput('first', false)");
  await page.until(present('.pane.focused:not([data-held]) .emulator:not(.unrendered) .xterm'), 'first pane resumed');
  assert.deepEqual(await page.eval(`controllerShell.events.filter(([, m]) => m.t === 'open' && m.id === 1 && m.take)
    .map(([, m]) => !!m.force)`), [false, true]);
});

test('a restored tab shows its holder until the person chooses it', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1100, 720);
  await loadTerminalTool('en', { example: 'restored', allHeld: true });
  const card = '.pane.focused .terminal-holder:not([hidden])';
  await page.until(present(card), 'restored pane shows the holder');
  assert.equal(await page.eval('controllerShell.events.filter(([, m]) => m.t === "open").length'), 0);
  await activate(page, '#tabs [aria-selected=true]');
  await page.until(present('.pane.focused .emulator:not(.unrendered) .xterm'), 'choosing the restored tab attaches');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "open").map(([, m]) => [m.id, m.take])'), [[1, true]]);
  assert.equal(await page.eval(present(card)), false);
});

test('restored tabs attach only when shown and reopen only after they were shown', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'restored' });
  const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").map(([, event]) => event.id)';
  await page.until(`${opens}.length === 1`, 'selected restored tab attaches');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 10);
  assert.deepEqual(await page.eval(opens), [1]);
  await activate(page, '.tab:nth-child(2)');
  await page.until(`${opens}.length === 2`, 'second tab attaches when shown');
  assert.deepEqual(await page.eval(opens), [1, 2]);
  await page.eval('controllerShell.online("first", false)');
  await page.until(present('.pane[data-away]'), 'computer goes away');
  await page.eval('controllerShell.online("first", true)');
  await page.until(`${opens}.length === 4`, 'both shown panes reattach');
  assert.deepEqual((await page.eval(opens)).slice(2).sort(), [1, 2]);
  assert.equal(await page.eval('controllerShell.terminalChannels'), 4);
});

test('tool loads earlier output and preserves the visible line', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'history' });
  const earlier = '.pane .terminal-load-earlier:not([hidden]) button';
  await page.until(present('.pane .emulator:not(.unrendered) .xterm'), 'initial replay drawn');
  await page.eval('controllerShell.scrollToTop()');
  await page.until(present(earlier), 'bounded replay offers earlier output');
  const visibleLine = 'controllerShell.topLine';
  const line = await page.eval(visibleLine);
  assert.ok(line);
  await activate(page, earlier);
  await page.until(present('.pane .emulator:not(.unrendered) .xterm'), 'full replay drawn');
  assert.equal(await page.eval(visibleLine), line);
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, event]) => event.t === "open").map(([, event]) => event.replay_limit ?? null)'), [81920, null]);
});

test('terminal tool offers Retry and Choose another terminal in each orientation', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const portrait of [false, true]) {
    await page.metrics(portrait ? 390 : 1280, 800, portrait);
    await loadTerminalTool('en', { portrait, example: 'timeout' });
    if (portrait) {
      await page.until(present('.terminal-portrait-row'), 'terminal list');
      await page.clickText('.terminal-portrait-row .list-row', 'Build');
    }
    const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").length';
    const opening = '.pane .terminal-opening:not([hidden])';
    await page.until(`${opens} === 1`, 'first open sent');
    assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    await page.until(`${opens} === 2`, 'automatic retry sent');
    assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    await page.until(`document.querySelector(${lit(opening)})?.querySelectorAll("button").length === 2`, 'failure choices');
    if (!portrait) {
      assert.equal(await page.clickText(opening + ' button', 'Retry', { exact: true }), true);
      await page.until(`${opens} === 3`, 'manual retry sent');
      assert.equal(await page.eval('controllerShell.expireOpening()'), true);
      await page.until(`${opens} === 4`, 'manual retry gets one automatic retry');
      assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    }
    assert.equal(await page.clickText(opening + ' button', 'Choose another terminal', { exact: true }), true);
    // Landscape: the sidebar's search finds another one.
    const chooser = portrait ? '[data-portrait-view="home"]' : '.side-search input';
    await page.until(present(chooser), 'terminal chooser');
  }
});

test('the tools capsule responds to a tap in a portrait app', { timeout: 30000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadControllerWindows();
  await tap(page, await centre(page, '.app-bar-capsule .tool-menu'));
  await page.until(present('.tool-menu-list:popover-open'), 'the tools menu opens from a tap');
});

test('installed mobile apps open the tool and computers in one window', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query) => query === '(display-mode: standalone)' ? { matches: true } : match(query);
    window.open = () => { throw new Error('opened a second window'); };
  }` });
  const list = '[data-page="list"]';
  const home = '.terminal-tool[data-portrait-view="home"]';
  // Shown, not only present: a workspace left for My computers stays hidden in the document.
  const toolHome = `!!document.querySelector(${lit(home + ' .terminal-portrait-row')})?.getClientRects().length`;
  const terminal = present('[data-portrait-view="terminal"] .pane.focused .xterm');
  const backButton = '.workspace-heading .title-back';
  const windowSetting = '#setting-windows-label';
  const historyIndex = async () => (await page.send('Page.getNavigationHistory')).result.currentIndex;
  const back = () => page.eval('history.back()');
  // Portrait has one menu, landscape has separate buttons.
  const openTool = async () => {
    if (await page.eval(`document.documentElement.dataset.layout === 'landscape'`)) {
      await activate(page, '.app-bar .tool-switch [data-tool=terminal]');
      return;
    }
    await activate(page, '.app-bar-capsule .tool-menu');
    await page.until(`!!document.querySelector('.tool-menu-list:popover-open')`, 'the tools');
    assert.ok(await page.clickText('.tool-menu-list:popover-open .menu-item', 'Terminal', { exact: true }));
  };
  const userAgents = [
    ['Android', 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36', 'Linux armv8l'],
    ['iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15', 'MacIntel'],
  ];
  for (const [device, userAgent, platform] of userAgents) {
    await t.test(device, async () => {
      await page.send('Emulation.setUserAgentOverride', { userAgent, platform });
      await page.metrics(390, 844, true, 1);
      await loadControllerWindows();
      await page.eval(`(async () => {
        localStorage.setItem('deskway.windows', '1');
        const { openWindow } = await import('/js/frames/app/windows.js');
        const { state } = await import('/js/frames/app/state.js');
        if (openWindow(state.devices[0])) throw new Error('the window preference took effect');
        await (await import('/js/frames/workspace/open.js')).openSettings();
      })()`);
      await page.until(`!!document.querySelector('[data-page=settings] #settings:not([hidden])')`, 'the settings page');
      assert.equal(await page.eval(`!!document.querySelector('${windowSetting}')`), false, 'an installed phone app offers no windows');
      // Opened from My computers, closing the settings goes back there.
      await page.eval("document.querySelector('[data-page=settings] .title-back').click()");
      await page.until(`${present(list)} && history.state?.view === 'list'`, 'My computers after the settings');
      const from = await historyIndex();
      await openTool();
      await page.until(toolHome, 'tool home');
      assert.equal(await historyIndex(), from + 2);
      assert.equal(await page.eval(`document.querySelector(${lit(backButton)}).getClientRects().length`), 1);
      assert.equal(await page.eval('document.referrer'), '');

      if (device === 'Android') {
        await capture(page, 'portrait-my-computers-back');
        for (const reload of [false, true]) {
          if (reload) {
            await openTool();
            await page.until(toolHome, 'tool home on reopening');
            const opened = await page.eval('performance.timeOrigin');
            await page.send('Page.reload');
            await page.until(`performance.timeOrigin > ${lit(opened)} && ${toolHome}`, 'tool home after reload');
          }
          assert.equal(await page.clickText('.terminal-portrait-row .list-row', 'Run tests'), true);
          await page.until(terminal, 'open portrait terminal');
          assert.equal(await historyIndex(), from + 2);
          await back();
          await page.until(toolHome, 'one Back puts the terminal back');
          assert.equal(await historyIndex(), from + 2);
          await back();
          await page.until(present(list), 'the next Back returns to My computers');
          assert.equal(await historyIndex(), from);
        }
      } else {
        await activate(page, backButton);
        await page.until(present(list), 'the page button returns to My computers');
        assert.equal(await historyIndex(), from);
      }
    });
  }

  const direct = new URL('?terminals', await page.eval('location.href'));
  await page.send('Page.navigate', { url: direct.href });
  await page.until(toolHome, 'tool opened directly');
  const directIndex = await historyIndex();
  await activate(page, backButton);
  await page.until(present(list), 'directly opened tool replaces its address');
  assert.equal(await historyIndex(), directIndex);

  await page.send('Emulation.setUserAgentOverride', { userAgent: userAgents[0][1], platform: userAgents[0][2] });
  await page.metrics(900, 550, true, 1);
  await loadControllerWindows({ portrait: false });
  await openTool();
  await page.until(present('.group-sidebar-terminal'), 'landscape tool rows at a wider size');
  assert.equal(await page.clickText('.group-sidebar-terminal', 'Run tests'), true);
  await page.until(present('.pane.focused .xterm'), 'saved terminal pane');
  const focused = await page.eval("document.querySelector('.tab[aria-selected=true]').textContent");
  const toolIndex = await historyIndex();
  const menu = '.menu:not([hidden])';
  const openMenu = () => activate(page, '.pane.focused [data-pane-action=pane_more]');
  await openMenu();
  await page.until(present(menu), 'landscape pane menu');
  await back();
  await page.until('!' + present(menu), 'Back closes the landscape menu');
  assert.equal(await historyIndex(), toolIndex);
  // Another tool is a switch in the same place, not a step to go back from.
  const desktop = present('.terminal-tool[data-tool=desktop]:not([hidden])');
  await openMenu();
  assert.equal(await page.clickText(menu + ' .menu-item', 'View desktop'), true);
  await page.until(desktop, 'the desktop tool on the same page');
  assert.equal(await historyIndex(), toolIndex);
  const opened = await page.eval('performance.timeOrigin');
  await page.send('Page.reload');
  await page.until(`performance.timeOrigin > ${lit(opened)} && ${desktop}`, 'the desktop tool after reload');
  await back();
  await page.until(present(list), 'Back leaves the workspace for My computers');
  await page.eval("import('/js/pages/login.js').then(({ signOut }) => signOut())");
  await page.until(present('.login'), 'sign-out shows the login form');
  assert.deepEqual(page.errors, []);
});

test('desktop installed apps open separate windows only in the landscape layout', { timeout: 30000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0', platform: 'Win32' });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query) => query === '(display-mode: standalone)' ? { matches: true } : match(query);
    window.openedUrls = [];
    window.open = (url, name) => { openedUrls.push([new URL(url).search, name]); return { closed: false }; };
  }` });
  await page.metrics(1280, 844, false);
  await loadControllerWindows({ portrait: false });
  const press = controlsOf(page);
  await press('.app-bar-settings');
  await page.until(present('.page #setting-windows-label'), 'the installed desktop window setting');
  assert.equal(await page.eval("document.querySelector('#setting-windows-label-hint').innerText"), 'Landscape layout only.');
  await press('[aria-labelledby=setting-windows-label]');
  await page.eval(`(async () => {
    const { state } = await import('/js/frames/app/state.js');
    const { openWindow } = await import('/js/frames/app/windows.js');
    const { appLayout } = await import('/js/frames/app/layout.js');
    appLayout.select('portrait');
    if (openWindow(state.devices[0])) throw new Error('portrait opened a window');
    appLayout.select('landscape');
    if (!openWindow(state.devices[0])) throw new Error('the window preference was ignored');
  })()`);
  assert.deepEqual(await page.eval('openedUrls'), [['?computer=first', 'deskway-computer:first']]);
  assert.equal(await page.eval('location.search'), '');
});

test('the sidebar keeps one lock label when the account arrives', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(900, 550, false);
  await loadTerminalTool();
  await page.until(present('.pane.focused .xterm'), 'connected workspace');
  await page.eval("controllerShell.lock('first', null)");
  const shows = (key) => `(() => {
    const label = document.querySelector(${lit(sidebarComputer('first') + ' .computer-state')});
    return label?.textContent === ${lit(WEB_TEXTS.en['sidebar.status.locked'])} && label.dataset.tip === ${lit(WEB_TEXTS.en[key])};
  })()`;
  await page.until(shows('workspace.locked'), 'lock reason in the sidebar');
  await page.eval("controllerShell.lock('first')");
  await page.until(shows('workspace.locked'), 'account available in the sidebar');
});

test('files dropped on a place in the Files sidebar go into it and the open folder stays', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
  await page.until('document.querySelector("[data-tool-area=files] .files-list")?.textContent.includes("README.md")', 'the folder');
  const home = `[...document.querySelectorAll('#group-sidebar .side-row[data-item]')].find((row) => row.textContent.includes('Home'))`;
  await page.until(`!!(${home})`, 'Home under the computer');
  const dropOn = (type) => `(${home}).dispatchEvent(Object.assign(new DragEvent(${lit(type)}, { bubbles: true, cancelable: true, dataTransfer: window.dropped })))`;
  await page.eval(`window.dropped = new DataTransfer(); window.dropped.items.add(new File(['notes'], 'notes.txt')); true`);
  assert.equal(await page.eval(dropOn('dragover')), false, 'the place takes the files');
  assert.equal(await page.eval(`(${home}).hasAttribute('data-drop-over')`), true, 'and shows it');
  await page.eval(dropOn('drop'));
  await page.until(`controllerShell.events.some(([id, m]) => id === 'first' && m.t === 'list' && m.folders_only && m.path?.[0] === btoa('projects') && m.path.length === 1)`, 'the place looked up');
  await page.until(`controllerShell.events.some(([id, m]) => id === 'first' && m.t === 'upload' && m.path?.[0] === btoa('projects') && m.path.length === 1)`, 'the upload into the place');
  await activate(page, '.transfer-trigger');
  await page.until(`document.querySelector('.transfer-panel:popover-open .transfer-main bdi')?.textContent === 'notes.txt'`, 'the upload shown');
  assert.equal(await page.eval(`(${home}).hasAttribute('data-drop-over')`), false);
  assert.equal(await page.eval('document.querySelector("[data-tool-area=files] .files-list").textContent.includes("README.md")'), true, 'the open folder stays');
  await activate(page, '.transfer-trigger');
  await page.eval("import('/js/frames/app/state.js').then(({navigate}) => navigate('list'))");
  await settle(page);
  assert.equal(await page.eval("import('/js/session/computers.js').then(({pageComputers}) => pageComputers.link('first').channel.filesClient.uploads.current.phase)"), 'offered');
});

test('installed apps can return to Files and open a Unix root', { timeout: 90000 }, async t => {
  for (const mobile of [false, true]) for (const portrait of [false, true]) {
    await t.test((mobile ? 'mobile' : 'desktop') + (portrait ? ' portrait' : ' landscape'), async t => {
      const { page, loadTerminalTool } = await launch(t);
      if (mobile) {
        await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile', platform: 'Linux armv8l' });
        await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
          const match = window.matchMedia.bind(window);
          window.matchMedia = query => query === '(display-mode: standalone)' ? { matches: true } : match(query);
        }` });
      } else await emulateTitleBar(page, { overlay: true });
      const [width, height] = mobile ? [844, 390] : [1280, 800];
      await page.metrics(portrait ? height : width, portrait ? width : height, mobile, mobile ? 2 : 1.5);
      await loadTerminalTool('en', { portrait, touch: mobile });
      if (!mobile) await insets(page, { right: 232, height: 32 });
      const press = controlsOf(page, mobile);
      const root = '.drives [data-computer=second] .drive-row .entry-open';
      for (const tool of ['files', 'desktop', 'files']) {
        await settle(page);
        if (portrait) {
          await press('.app-bar-capsule .tool-menu');
          assert.ok(await page.clickText('.tool-menu-list:popover-open .menu-item', tool === 'files' ? 'Files' : 'Desktop', { exact: true }));
        } else await press('.tool-switch [data-tool=' + tool + ']');
        await page.until(present(tool === 'files' ? root : '.screen-wall'), tool);
        await settle(page);
        assert.equal(await page.eval("document.getElementById('dialog-root').textContent"), '');
      }
      const look = await page.eval(`(() => {
        const style = selector => getComputedStyle(document.querySelector(selector));
        const frame = document.querySelector('.resource-body') ? document.querySelector('#pane-area') : document.querySelector('[data-tool-area=files]');
        const edge = getComputedStyle(frame, '::after');
        const theme = document.createElement('i').style;
        theme.color = document.querySelector('meta[name="theme-color"]').content;
        return [style('.app-bar').backgroundColor === theme.color, style('.app-bar-account svg path').strokeWidth,
          edge.display !== 'none', edge.clipPath, !!document.querySelector('.terminal-tool-keyboard')];
      })()`);
      assert.deepEqual(look, [true, '1.2px', !mobile && !portrait, portrait ? 'none' : 'inset(10px 0px 0px)', false]);
      const heading = portrait ? '.drives [data-computer=second] .computer-fold' : sidebarComputer('second') + ' .side-press';
      // A narrow landscape starts with shortcuts only. Show the places before folding them.
      if (!portrait && await page.eval("document.getElementById('group-sidebar').classList.contains('sidebar-compact')")) {
        assert.equal(await page.eval(`document.querySelector(${lit(heading)}).ariaExpanded`), null);
        await page.eval(`document.querySelector(${lit(heading)}).scrollIntoView({ block: 'nearest' })`);
        await press(heading);
        await page.until("document.querySelectorAll('.drives [data-computer]').length === 1", 'shortcut selects one computer');
        await press('#group-toggle');
        await page.until("!document.querySelector('[data-sidebar-motion]')", 'sidebar expanded');
      }
      for (const expanded of [false, true]) {
        await page.eval(`document.querySelector(${lit(heading)}).scrollIntoView({ block: 'nearest' })`);
        await press(heading);
        await settle(page);
        assert.equal(await page.eval(`document.querySelector(${lit(heading)}).ariaExpanded`), String(expanded));
      }
      await press(root);
      await page.until("controllerShell.events.some(([host, m]) => host === 'second' && m.t === 'list' && m.path?.length === 0)", 'Unix root listing');
      assert.deepEqual(page.errors, []);
    });
  }
});

test('Files lists every computer\'s drives with their kind, file system and space without a sortable header', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: 'files' }))`);
  const rows = `[...document.querySelectorAll('.drives-table .drive-row:not(.drive-away)')].map((row) => [...row.children].map((cell) => cell.textContent.trim()))`;
  await controlsOf(page)('#group-sidebar .computer-filter');
  await controlsOf(page)('.menu:popover-open > [role=menuitemcheckbox]');
  await controlsOf(page)('#group-sidebar .computer-filter');
  await page.until(`${rows}.length === 3`, 'the drives of both computers');
  // Every computer in the list's order; one that is away lists no drive and keeps one placeholder in their place.
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.drives-table section')].map((section) => [section.dataset.computer, section.hasAttribute('data-off'),
    section.querySelectorAll('.drive-row:not(.drive-away)').length, section.querySelectorAll('.drive-away').length])`),
    [['first', false, 2, 0], ['second', false, 1, 0], ['offline', true, 0, 1]]);
  await controlsOf(page)('.drive-compare');
  // By name: its own label and letter, or its kind when it has no label; sizes as the platform says them.
  const [removable, system, root] = await page.eval(rows);
  // The space first (used, total, free), then the kind and the file system.
  assert.deepEqual(system.slice(0, 6), ['System (C:)', '96%', '476 GB', '20.0 GB', 'Local disk', 'NTFS']);
  assert.deepEqual([removable[0], ...removable.slice(4, 6)], ['Removable disk (D:)', 'Removable disk', 'exFAT']);
  assert.deepEqual([root[0], ...root.slice(4, 6)], ['/', 'Local disk', 'ext4']);
  assert.equal(await page.eval(`document.querySelectorAll('.drives-table .drive-used.warn, .drives-table .drive-used.high').length`), 1, 'a nearly full drive is marked');
  assert.equal(await page.eval("document.querySelector('.drives-table .table-head') === null"), true);
  // A computer selection shows just its drives; pressing one opens the folder.
  assert.equal(await pressSidebar(page, 'Workstation'), true);
  await page.until(`${rows}.length === 2`, 'the selected computer’s drives');
  assert.equal(await page.eval(`!!document.querySelector('[data-tool-area=files] .view-single:not([hidden]) .files-list')`), false);
  await click(page, await centre(page, '.drives-table .drive-row .files-label'));
  await page.until(`document.querySelector('.terminal-tool').dataset.tool === 'files' && !!document.querySelector('[data-tool-area=files] .files-list')`, 'the drive opened');
});

test('the layer moves, resizes, fills, keeps its size and closes, and Go to takes its view to its tool', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  const layer = '.workspace-layer';
  const box = () => page.eval(`(() => { const r = document.querySelector('${layer}').getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()`);
  const openFiles = async () => {
    await activate(page, '.pane [data-pane-action="pane_more"]');
    assert.equal(await page.clickText('.menu:not([hidden]) .menu-item', 'View files'), true);
    await page.until(`document.querySelector('${layer}:not([hidden]) .files-list')?.textContent.includes('README.md')`, 'files in the layer');
    // Measured once it has come in (frames/transition.js).
    await page.until(`!document.querySelector('${layer}').getAnimations().length`, 'the layer has come in');
  };
  await openFiles();
  const [x, y, width, height] = await box();
  // Opened in the middle, below the bar, at two thirds of the area by default.
  assert.ok(Math.abs(x + width / 2 - 640) <= 1 && y >= await page.eval(`document.querySelector('.app-bar').getBoundingClientRect().bottom`), `${[x, y, width, height]}`);
  // Moved by its bar, it keeps its size; its south-east corner resizes it.
  await dragBy(page, [x + 120, y + 12], [-60, 40]);
  assert.deepEqual(await box(), [x - 60, y + 40, width, height]);
  await dragBy(page, [x - 60 + width - 2, y + 40 + height - 2], [-100, -80]);
  assert.deepEqual(await box(), [x - 60, y + 40, width - 100, height - 80]);
  // Never smaller than 480 × 320.
  await dragBy(page, [x - 60 + width - 102, y + 40 + height - 82], [-800, -800]);
  assert.deepEqual((await box()).slice(2), [480, 320]);
  // A double click on the bar fills the workspace and back.
  const small = await box();
  await click(page, [small[0] + 120, small[1] + 12], 'left', 2);
  assert.deepEqual((await box()).slice(2), [1280, await page.eval(`innerHeight - Math.round(document.querySelector('.app-bar').getBoundingClientRect().bottom)`)]);
  await page.eval(`document.querySelector('${layer} .layer-bar').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  assert.deepEqual(await box(), small);
  // Esc closes Files; opened again it keeps the size it was given.
  assert.equal(await page.eval(`document.querySelector('${layer}').contains(document.activeElement)`), true, 'the keyboard is in the layer');
  const kb = keyboardOf(page);
  await kb.key('Escape');
  await page.until(`document.querySelector('${layer}').hidden`, 'Esc closes');
  await openFiles();
  assert.deepEqual((await box()).slice(2), [480, 320]);
  // A press outside closes it; so does Back.
  await click(page, [20, 780]);
  await page.until(`document.querySelector('${layer}').hidden`, 'a press outside closes');
  await openFiles();
  await page.eval('history.back()');
  await page.until(`document.querySelector('${layer}').hidden`, 'Back closes');
  assert.equal(await page.eval(`document.querySelector('.terminal-tool').dataset.tool`), 'terminal', 'and the workspace stays');
  // Go to: the Files tool, on that computer, at that folder.
  await openFiles();
  await page.eval(`document.querySelector('${layer} .layer-go').click()`);
  await page.until(`document.querySelector('.terminal-tool').dataset.tool === 'files' && document.querySelector('[data-tool-area=files] .files-list')?.textContent.includes('README.md')`, 'Files at the same folder');
  assert.equal(await page.eval(`document.querySelector('${layer}').hidden`), true);
  assert.deepEqual(page.errors, []);
});

// Terminal cells a text takes: wide characters take two.
const cells = text => [...text].reduce((n, c) => n + (/[^\x00-\x7f•]/.test(c) ? 2 : 1), 0);

// The centre of a cell in the focused pane, counted from 0.
function cellPoint(page, column, row) {
  return page.eval(`(() => {
    const [, { cols, rows }] = controllerShell.events.filter(([, m]) => m.cols).at(-1);
    const r = document.querySelector('.pane.focused .xterm-screen').getBoundingClientRect();
    return [r.left + (${column} + 0.5) * r.width / cols, r.top + (${row} + 0.5) * r.height / rows];
  })()`);
}

// The second cell of `part` on a screen row that reads `line`.
const pointAt = (page, line, part, row) => cellPoint(page, cells(line.slice(0, line.indexOf(part))) + 1, row);

async function terminalOutput(t, phone, text) {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(phone ? 390 : 1280, 844, phone, 1);
  await loadTerminalTool('en', { portrait: phone });
  return outputChoices(page, phone, text);
}

async function outputChoices(page, phone, text) {
  if (phone) await clickSteady(page, "document.querySelector('.terminal-portrait-row .list-row')", tap);
  await page.until("controllerShell.attached.length && !!document.querySelector('.pane.focused .xterm-screen')", 'attached terminal');
  await page.eval(`controllerShell.output('first', '\\x1b[2J\\x1b[H' + ${lit(text)} + '\\r\\n')`);
  const menu = phone ? '.terminal-url-menu' : '.point-menu:popover-open';
  const choices = async () => {
    await settle(page);
    const [x, y] = await cellPoint(page, 3, 0);
    const opened = () => page.until(present(menu), 'terminal choices', 3000);
    if (phone) await heldPress(true, opened)(page, [x, y]);
    else {
      // A right press can arrive without a preceding move.
      await click(page, [x, y], 'right');
      await opened();
    }
    return [x, y];
  };
  return { page, menu, choices };
}

const url = 'http://LOCALHOST:3000';
const destination = new URL(url).href;
for (const [phone, text] of [[false, url], [true, url], [true, "'/projects/notes.txt'"]]) {
  test('clipboard refusal for ' + (phone ? 'touch ' : 'mouse ') + text, async t => {
    const { page, menu, choices } = await terminalOutput(t, phone, text);
    await choices();
    await page.eval(`window.writes = [];
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { writes.push(value); throw Error(); } } })`);
    await clickSteady(page, `document.querySelector('${menu} .menu-item:last-child')`, phone ? tap : click);
    await page.until('writes.length', 'clipboard attempted', 3000);
    assert.deepEqual(await page.eval('writes'), [text]);
    assert.equal(await page.eval(`[...document.querySelectorAll('.toast')].filter(el => el.innerText.includes(${lit(WEB_TEXTS.en['clip.writeDenied'])})).length`), 1);
    await capture(page, 'denied-' + (text === url ? 'link-' : 'path-') + phone);
  });
}

for (const [phone, osc] of [[false, false], [false, true], [true, false]]) {
  test('terminal file opens locally without listing or downloading ' + (osc ? 'OSC 8' : phone ? 'touch' : 'mouse'), async t => {
    const path = 'C:/Projects/sample image.png';
    const text = osc ? '\x1b]8;;file:///C:/Projects/sample%20image.png\x07Picture\x1b]8;;\x07' : '(' + path + ')';
    const { page, menu, choices } = await terminalOutput(t, phone, text);
    await markHere(page, 'first');
    if (osc) {
      await hover(page, await cellPoint(page, 3, 0));
      await page.until(present('.pane.focused .xterm-cursor-pointer'), 'OSC 8 hover');
    }
    const point = await choices();
    assert.ok(await page.eval(`document.querySelector('${menu}').innerText.includes('Open')`));
    await keyboardOf(page).key('Escape');
    await settle(page);
    if (!phone) {
      await hover(page, point);
      await page.until(present('.pane.focused .xterm-cursor-pointer'), 'file link', 3000);
    }
    await page.eval('controllerShell.events.length = 0');
    await (phone ? tap : click)(page, point);
    await page.until(present('.point-menu:popover-open'), 'local file choices');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.point-menu:popover-open .menu-item')].map(item => item.innerText)`),
      ['Open', 'Preview', 'Show in system file manager', 'Copy path']);
    assert.equal(await page.eval("controllerShell.events.some(([,m]) => ['open_default','list','download','reveal_entry','content_open'].includes(m.t))"), false);
    assert.ok(await page.clickText('.point-menu:popover-open .menu-item', 'Open', { exact: true }));
    await page.until("controllerShell.events.some(([, m]) => m.t === 'open_default')", 'opened by operating system', 3000);
    assert.deepEqual(await page.eval("controllerShell.events.map(([, m]) => m.t).filter(t => ['open_default','list','content_open','desk-open'].includes(t))"), ['open_default']);
    assert.equal(await page.eval("document.querySelector('.workspace-layer').hidden"), true);
    assert.deepEqual(page.errors, []);
  });
}

test('a terminal row can end one hard-wrapped path and begin another', async t => {
  const archive = 'C:/Users/test/文档/report-final.zip';
  const notes = 'C:/Users/test/文档/说明文件.txt';
  const rows = ['Files (C:/Users/test/文档/report-', 'final.zip) and (C:/Users/test/文档/说明', '文件.txt) ready'];
  const { page } = await terminalOutput(t, false, rows.join('\r\n'));
  await settle(page);
  await page.eval(`Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.copiedPath = text; } } })`);
  for (const [row, part, path] of [[0, 'report', archive], [1, 'final', archive], [1, 'Users', notes], [2, 'txt', notes]]) {
    const point = await pointAt(page, rows[row], part, row);
    await hover(page, point);
    await page.until(present('.pane.focused .xterm-cursor-pointer'), 'path link', 3000);
    await click(page, point, 'right');
    await page.until(present('.point-menu:popover-open'), 'path menu');
    await page.eval('window.copiedPath = null');
    assert.ok(await page.clickText('.point-menu:popover-open .menu-item', 'Copy path'));
    assert.equal(await page.eval('window.copiedPath'), path);
  }
  assert.deepEqual(await page.eval("controllerShell.events.filter(([,m]) => m.t === 'resolve-terminal-path').map(([,m]) => m.text)"),
    [archive, notes]);
});

// Rows are what the program writes; a padded row fills the width so the terminal wraps it.
for (const [name, rows, padded, targets] of [
  ['a table wraps its description and path independently',
    ['八个世界  查看 PNG (C:/Users/test/obstacle-', '新旧对比  comparison.png)'], false,
    [[0, 'obstacle', 'C:/Users/test/obstacle-comparison.png'], [1, 'comparison', 'C:/Users/test/obstacle-comparison.png']]],
  ['a TUI pads and indents two parenthesized paths',
    ['• Build (C:/Users/test/文档/report-', '  final.zip) is ready. Notes: (C:/Users/test/', '  文档/notes.txt).'], true,
    [[0, 'report', 'C:/Users/test/文档/report-final.zip'], [1, 'final', 'C:/Users/test/文档/report-final.zip'],
      [1, 'Users', 'C:/Users/test/文档/notes.txt'], [2, 'notes', 'C:/Users/test/文档/notes.txt']]],
  ['a program breaks a bare path onto an indented row',
    ['4. C:/Users/test/文档/2026-12-16/report-', '   final.zip', 'next'], false,
    [[0, 'report', 'C:/Users/test/文档/2026-12-16/report-final.zip'], [1, 'final', 'C:/Users/test/文档/2026-12-16/report-final.zip']]],
  ['an unquoted folder runs with its spaces to the end of the line',
    ['8. C:/Program Files', '9. C:/Users/test'], false,
    [[0, 'Program', 'C:/Program Files'], [0, 'Files', 'C:/Program Files']]],
]) {
  test('the whole local file opens from every part when ' + name, async t => {
    const { page } = await terminalOutput(t, false, '');
    await markHere(page, 'first');
    await page.eval(`controllerShell.pathFiles = ${lit([...new Set(targets.map(([, , path]) => path))])}`);
    const cols = await page.eval("controllerShell.events.filter(([,m]) => m.cols).at(-1)[1].cols");
    const text = padded ? rows.map((line, i) => i === rows.length - 1 ? line : line + ' '.repeat(cols - cells(line))).join('')
      : rows.join('\r\n');
    await page.eval(`controllerShell.output('first', '\\x1b[2J\\x1b[H\\x1b[?1000h' + ${lit(text)})`);
    await settle(page);
    const points = [];
    for (const [row, part, path] of targets) points.push([await pointAt(page, rows[row], part, row), path]);
    for (const [point, path] of points) {
      await hover(page, point);
      await page.until(present('.pane.focused .xterm-cursor-pointer'), 'file link ' + point, 3000);
      await click(page, point);
      await page.until(present('.point-menu:popover-open'), 'file actions', 3000);
      assert.ok(await page.clickText('.point-menu:popover-open .menu-item', 'Show in system file manager'));
      await page.until(`controllerShell.events.some(([,m]) => m.t === 'reveal_entry' && m.entry.stamp === ${lit(path)})`, 'file selected', 3000);
      await page.eval('controllerShell.events.length = 0');
    }
  });
}

test('both rows of a hard-wrapped installer link resolve to one file without launching it', async t => {
  const first = 'C:/Users/test/Desktop/Deskway-419fe44b/DeskwayHost-Setup-';
  const last = 'windows-x64-0.3.0-trial.419fe44b.exe';
  const { page } = await terminalOutput(t, false, 'Download (' + first + '\r\n' + last + ')');
  await settle(page);
  const second = await pointAt(page, last, 'x64', 1);
  for (const point of [await pointAt(page, 'Download (' + first, 'Setup', 0), second]) {
    await hover(page, point);
    await page.until(present('.pane.focused .xterm-cursor-pointer'), 'file link');
    await click(page, point);
    await page.until(present('#choose-one[open]'), 'installer actions');
    const menu = await page.eval("document.querySelector('#choose-one').innerText");
    assert.ok(menu.includes(last) && menu.includes('Show in Files') && menu.includes('Download to this device'), menu);
    await keyboardOf(page).key('Escape');
    await settle(page);
  }
  const requests = await page.eval("controllerShell.events.map(([,m]) => m).filter(m => m.t === 'resolve-terminal-path' || m.t === 'open_default').map(m => m.text)");
  assert.deepEqual(requests, [first + last]);

  await markHere(page, 'first');
  await click(page, second);
  await page.until("controllerShell.events.some(([,m]) => m.t === 'reveal_entry')", 'selected local installer');
  const actions = await page.eval(`controllerShell.events.map(([,m]) => m)
    .filter(m => ['reveal_entry', 'open_default', 'download'].includes(m.t)).map(m => [m.t, m.entry.stamp])`);
  assert.deepEqual(actions, [['reveal_entry', 'installer']]);
});

test('a local folder link opens its stamped directory in the system file browser', async t => {
  const { page, choices } = await terminalOutput(t, false, 'C:/Projects');
  await markHere(page, 'first');
  const point = await choices();
  await keyboardOf(page).key('Escape');
  await settle(page);
  await hover(page, point);
  await page.until(present('.pane.focused .xterm-cursor-pointer'), 'folder link');
  await click(page, point);
  await page.until("controllerShell.events.some(([,m]) => m.t === 'open_folder')", 'opened folder');
  const dir = await page.eval("controllerShell.events.find(([,m]) => m.t === 'open_folder')[1].dir");
  assert.ok(dir.stamp && dir.path.length);
  assert.equal(await page.eval("document.querySelector('.workspace-layer').hidden"), true);
});

test('tapping two image paths sharing a terminal row selects the matching file', async t => {
  const { page } = await terminalOutput(t, true, '');
  await markHere(page, 'first');
  const base = 'C:/My Docs/dream-road-wardrobe/tools/out/dusk-wardrobe/';
  const paths = [base + 'pelican-slow.png', base + 'pelican-fast.png'];
  const rows = ['查看低速效果 (C:/My Docs/dream-', '  road-wardrobe/tools/out/dusk-',
    '  wardrobe/pelican-slow.png) · 高速 (C:/My Docs/',
    '  dream-road-wardrobe/tools/out/dusk-', '  wardrobe/pelican-fast.png)'];
  const cols = await page.eval("controllerShell.events.filter(([,m]) => m.cols).at(-1)[1].cols");
  // A padded row wraps in xterm. The program inserts the other two line breaks.
  const padded = line => line + ' '.repeat(cols - cells(line));
  const text = [padded(rows[0]) + rows[1], rows[2], padded(rows[3]) + rows[4]].join('\r\n');
  await page.eval(`controllerShell.pathFiles = ${lit(paths)};
    controllerShell.output('first', '\\x1b[2J\\x1b[H' + ${lit(text)})`);
  await settle(page);
  const points = [];
  for (const [row, part, path] of [[2, 'slow', paths[0]], [2, 'Docs', paths[1]], [0, 'dream', paths[0]], [4, 'fast', paths[1]]]) {
    points.push([await pointAt(page, rows[row], part, row), path]);
  }
  for (const [point, path] of points) {
    await tap(page, point);
    await page.until(present('.point-menu:popover-open'), 'file menu for ' + path, 2000);
    assert.ok(await page.clickText('.point-menu:popover-open .menu-item', 'Show in system file manager'));
    await page.until(`controllerShell.events.some(([,m]) => m.t === 'reveal_entry' && m.entry.stamp === ${lit(path)})`, 'selected ' + path, 2000);
    await page.eval("controllerShell.events.length = 0");
  }
});

test('tapping the continuation of a hard-wrapped path resolves the complete name', async t => {
  const { page } = await terminalOutput(t, true, '(C:/Projects/sample im\r\nage.png)');
  await markHere(page, 'first');
  await settle(page);
  await tap(page, await cellPoint(page, 1, 1));
  await page.until(present('.point-menu:popover-open'), 'local file choices');
  assert.ok(await page.clickText('.point-menu:popover-open .menu-item', 'Show in system file manager'));
  await page.until("controllerShell.events.some(([, m]) => m.t === 'reveal_entry')", 'selected by operating system', 3000);
  assert.equal(await page.eval("controllerShell.events.some(([, m]) => m.t === 'open_default')"), false);
  assert.deepEqual(await page.eval("controllerShell.events.filter(([, m]) => m.t === 'resolve-terminal-path').map(([, m]) => m.text)"),
    ['C:/Projects/sample image.png']);
});

test('holding the continuation of a broken path names the whole file in its menu', async t => {
  const rows = ['C:/Projects/report-', '  final.zip'];
  const { page } = await terminalOutput(t, true, rows.join('\r\n'));
  await page.eval(`controllerShell.pathFiles = ${lit(['C:/Projects/report-final.zip'])}`);
  await settle(page);
  await heldPress(true, () => page.until(present('.terminal-url-menu'), 'path menu', 3000))(page, await pointAt(page, rows[1], 'final', 1));
  assert.equal(await page.eval("document.querySelector('.terminal-url-destination').textContent"), 'C:/Projects/report-final.zip');
});

test('portrait file link previews in place, shows received bytes and cancels on close', async t => {
  const { page, choices } = await terminalOutput(t, true, '(C:/Projects/sample image.png)');
  const point = await choices();
  await keyboardOf(page).key('Escape');
  await page.eval(`(async () => {
    const { FileManager } = await import('/js/session/file-manager.js');
    const { FilesView } = await import('/js/tools/files/files-view.js');
    const request = FileManager.prototype.request;
    FileManager.prototype.request = function(type, fields, ...rest) {
      if (type === 'content_open' && fields.purpose === 'preview') return Promise.resolve({ handle: 'test', size: 13, preview: 'image' });
      if (type === 'content_close') return Promise.resolve({});
      return request.call(this, type, fields, ...rest);
    };
    FilesView.prototype.openContent = async () => ({
      bytes: (handle, size, { progress, signal }) => new Promise(resolve => {
        progress(6, size);
        signal.addEventListener('abort', () => { window.cancelled = true; resolve([]); });
      }),
    });
  })()`);
  await settle(page);
  await tap(page, point);
  await page.until(present('#choose-one[open]'), 'remote file actions');
  assert.ok(await page.clickText('#choose-one button', 'Preview'));
  await page.until("document.querySelector('.preview-body')?.textContent.includes('46%')", 'real progress');
  assert.ok(await page.eval(`(() => {
    const pane = document.querySelector('.preview-pane');
    return pane.offsetWidth === pane.parentElement.clientWidth && pane.offsetHeight === pane.parentElement.clientHeight;
  })()`));
  await controlsOf(page, true)('.preview-top > button:last-child');
  await page.until('window.cancelled', 'preview cancelled');
  assert.equal(await page.eval("controllerShell.events.some(([,m]) => ['open_default','desk-open'].includes(m.t))"), false);
});

test('pressing a terminal URL here and elsewhere', { timeout: 240000 }, t => workspaceModes(t, async ({ page, phone, mode, lang }) => {
  const { menu, choices } = await outputChoices(page, phone, url);
  const words = WEB_TEXTS[lang];
  await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
    window.hostLink = pageComputers.link('first');
    window.opened = [];
    window.open = url => opened.push(url);
    const send = hostLink.channel.send.bind(hostLink.channel);
    hostLink.channel.send = message => {
      if (message.t !== 'open-terminal-url') return send(message);
      window.requested = message.url;
      queueMicrotask(() => hostLink.emit('workspace', { event: 'open-terminal-url-result', value: { seq: message.seq, ok: true } }));
      return true;
    };
  })`);
  for (const here of [true, false]) {
    await markHere(page, here ? 'first' : null);
    const [x, y] = await choices();
    const labels = await page.eval(`[...document.querySelectorAll('${menu} .menu-item-label')].map(el => el.textContent)`);
    assert.deepEqual(labels, [...(here ? [] : [words['terminal.openOnComputer'].replace('{name}', 'Workstation')]),
      words['terminal.openHere'], words['terminal.copyLink']], mode);
    await capture(page, 'link-' + mode + '-' + here);
    await keyboardOf(page).key('Escape');
    await page.until('!(' + present(menu) + ')', 'closed choices', 3000);
    if (!phone) {
      await hover(page, [x, y]);
      await page.until(present('.pane.focused .xterm-cursor-pointer'), 'hovered URL', 2500);
    }
    await (phone ? tap : click)(page, [x, y]);
    const desktop = '.workspace-layer[data-kind=desktop]:not([hidden]) .session';
    if (here) {
      await page.until('opened.length || window.requested', 'local press', 3000);
      assert.deepEqual(await page.eval(`[opened, !!window.requested, ${present(desktop)}]`), [[destination], false, false]);
    } else {
      await page.until(present(menu), 'remote press asks');
      assert.deepEqual(await page.eval('[opened, !!window.requested]'), [[destination], false]);
      await clickSteady(page, `document.querySelector('${menu} .menu-item')`, phone ? tap : click);
      await page.until(present('.toast button'), 'remote open confirmed');
      assert.deepEqual(await page.eval(`[opened, requested, ${present(desktop)}]`), [[destination], destination, false]);
      await controlsOf(page, phone)('.toast button');
      await page.until(present(desktop), 'explicit view desktop', 4000);
    }
    await capture(page, 'opened-link-' + mode + '-' + here);
  }
  await controlsOf(page, phone)(phone ? '.workspace-layer .layer-back' : '.workspace-layer .layer-bar > button:last-child');
  await page.until('document.querySelector(".workspace-layer").hidden', 'desktop layer closed');
}, { languages: LANGS }));

test('remote links ask even without pointer coordinates and only the chosen destination opens', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  const result = await page.eval(`(async () => {
    const { terminalLinks } = await import('/js/tools/terminal/links.js');
    const sent = [], shown = [], opened = [], listeners = new Set();
    window.open = (url) => { opened.push(url); };
    const link = { device: { id: 'pc', name: 'Workstation' }, on: (event, fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      channel: { caps: new Set(['desk', 'input']), send(message) {
        sent.push(message);
        queueMicrotask(() => { for (const fn of listeners) fn({ event: 'open-terminal-url-result', value: { seq: message.seq, ok: true } }); });
        return true;
      } } };
    const links = terminalLinks({ root: document.body, source: { link: () => link }, openedOn: device => shown.push(device.id), note: () => {} });
    const row = { computer: 'pc', wire: 7 };
    const linkText = text => ({ text, url: new URL(text) });
    links.open(linkText('http://localhost:3000/'), { row });
    const first = () => document.querySelector('.point-menu:popover-open .menu-item');
    if (sent.length || opened.length) throw Error('opened before selection');
    first().click();
    await Promise.resolve();
    links.open(linkText('https://example.com/docs'), { row, at: { x: 200, y: 200 } });
    const items = [...document.querySelectorAll('.menu:not([hidden]) .menu-item')].map((item) => item.querySelector('.menu-item-label').textContent);
    first().click();
    return { sent: sent.map(({ t, id, url }) => [t, id, url]), shown, opened, items };
  })()`);
  assert.deepEqual(result, {
    sent: [['open-terminal-url', 7, 'http://localhost:3000/']], shown: ['pc'], opened: ['https://example.com/docs'],
    items: ['Open on this device', 'Open in the browser on Workstation', 'Copy link'],
  });
});

test('Open on computer shows the computer\'s desktop in the layer, and Go to takes it to the desktop tool', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
  const readme = `[...document.querySelectorAll('[data-tool-area=files] .files-row')].find((row) => row.textContent.includes('README.md'))`;
  await page.until(`!!(${readme})`, 'the folder');
  await page.eval(`(${readme}).querySelector('.entry-menu')?.click()`);
  await page.until(present('.menu:not([hidden]) .menu-item'), 'the file menu');
  assert.equal(await page.clickText('.menu:not([hidden]) .menu-item', 'Open on computer', { exact: true }), true);
  await page.until(`document.querySelector('.workspace-layer:not([hidden])')?.dataset.kind === 'desktop' && !!document.querySelector('.workspace-layer .session')`, 'the desktop in the layer');
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".workspace-layer .layer-title > *")].map((part) => part.textContent)'), ['Workstation', 'Desktop']);
  // The desktop stays inside the layer, under its bar.
  assert.equal(await page.eval(`(() => { const body = document.querySelector('.workspace-layer .layer-body').getBoundingClientRect();
    const desk = document.querySelector('.workspace-layer .session').getBoundingClientRect();
    return desk.top >= body.top && desk.left >= body.left && desk.right <= body.right && desk.bottom <= body.bottom; })()`), true);
  assert.equal(await page.eval(`controllerShell.events.some(([id, m]) => id === 'first' && m.t === 'open_default')`), true);
  assert.equal(await page.eval(`document.querySelector('.terminal-tool').dataset.tool`), 'files', 'Files stays under it');
  await page.eval(`document.querySelector('.workspace-layer .layer-go').click()`);
  await page.until(`document.querySelector('.terminal-tool').dataset.tool === 'desktop' && document.querySelector('.workspace-layer').hidden && !!document.querySelector('[data-tool-area=desktop] .session:not([hidden])')`, 'the desktop tool');
  assert.deepEqual(page.errors, []);
});

test('Files opens a terminal in a folder', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
  const readme = `[...document.querySelectorAll('[data-tool-area=files] .files-row')].find((row) => row.textContent.includes('README.md'))`;
  await page.until(`!!(${readme})`, 'the folder');
  // The folder's menu opens a terminal there.
  await click(page, await centre(page, '.files-bar button[aria-label="Folder actions"]'));
  await page.until(present('.menu:not([hidden]) .menu-item'), 'the folder menu');
  await clickSteady(page, "[...document.querySelectorAll('.files-menu .menu:not([hidden]) .menu-item')].find(b => b.textContent === 'Open a terminal here')");
  await page.until(`document.querySelector('.terminal-tool').dataset.tool === 'terminal' && controllerShell.events.some(([id, m]) => id === 'first' && m.t === 'open' && m.new && m.dir === 'C:\\\\projects\\\\deskway')`, 'a new terminal in the folder');
  assert.deepEqual(page.errors, []);
});

test('a file a program sends can be shown in Files, in the layer over the terminals', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`controllerShell.sendOffer('first', ['/projects/deskway/README.md'])`);
  await page.until(present('.terminal-send-note'), 'the offer');
  assert.equal(await page.clickText('.terminal-send-note button', 'Show in Files', { exact: true }), true);
  await page.until(`document.querySelector('.workspace-layer:not([hidden])')?.dataset.kind === 'files' && document.querySelector('.workspace-layer .files-list')?.textContent.includes('README.md')`, 'Files at the file');
  assert.equal(await page.eval(`controllerShell.events.some(([id, m]) => id === 'first' && m.t === 'resolve-terminal-path' && m.text === '/projects/deskway/README.md')`), true);
  assert.equal(await page.eval(`document.querySelector('.terminal-tool').dataset.tool`), 'terminal');
  assert.deepEqual(page.errors, []);
});

test('downloads distinguish a local copy from the original and uploads locate their destination', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await loadTerminalTool();
  const cards = await page.eval(`(async () => {
    const { TransferList } = await import('/js/ui/transfer-list.js');
    Object.defineProperty(navigator, 'canShare', { value: () => false });
    const shown = [];
    const job = { phase: 'ended', size: 5, request: { direction: 'upload', name: 'notes.txt', path: ['cHJvamVjdHM'] } };
    const card = (reveal) => new TransferList(null, { dismiss() {} }, reveal).card(job);
    const offered = card(({ path, name }, activate) => shown.push([path, name, activate]));
    for (const action of offered.actions) action.run();
    return { offered: offered.actions.map(({ text }) => text), without: card().actions.length, shown,
      download: [undefined, () => new Blob()].map(localFile =>
        new TransferList(null, { dismiss() {} }, () => {}).card({ ...job, localFile,
          request: { ...job.request, direction: 'download' } }).actions.map(a => a.text)) };
  })()`);
  assert.deepEqual(cards, { offered: ['Open', 'Show in Files'], without: 0,
    shown: [true, false].map(open => [['cHJvamVjdHM'], 'notes.txt', open]), download: [['Show original in Files'], ['Open', 'Show original in Files']] });
});

test('files dropped on a desktop go to the computer\'s Downloads through the Files upload', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'desktop', computer: 'first' }))`);
  await page.until(present('[data-tool-area=desktop] .desktop-surface'), 'the desktop');
  await page.eval(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(30 << 20)], 'large.bin'));
    document.querySelector('[data-tool-area=desktop] .desktop-surface').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  })()`);
  // Larger than the desktop's own file channel took, into Downloads.
  const downloads = [btoa('projects'), btoa('Downloads')];
  await page.until(`controllerShell.events.some(([id, m]) => id === 'first' && m.t === 'upload' && m.name.endsWith('large.bin') && JSON.stringify(m.path) === ${lit(JSON.stringify(downloads))} && m.size === 30 << 20)`, 'the upload to Downloads');
  assert.equal(await page.eval(`document.querySelector('.terminal-tool').dataset.tool`), 'desktop');
});

for (const portrait of [true, false]) test('transfer completion keeps long names and actions on one line in ' + (portrait ? 'portrait' : 'landscape'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(portrait ? 320 : 568, portrait ? 740 : 320, true, 1);
  await loadTerminalTool(portrait ? 'zh-Hans' : 'en', { portrait, touch: true });
  if (portrait) await clickSteady(page, "document.querySelector('.terminal-portrait-row .list-row')", tap);
  await page.until(present('.pane.focused .xterm'), 'terminal open');
  await page.eval(`(async () => {
    const { frameBar } = await import('/js/frames/app/frame.js');
    const { fileTransferView } = await import('/js/ui/transfer-list.js');
    const transfers = fileTransferView(null, {
      center: frameBar().transfers, retain() {}, reveal() {}, connected: () => true, device: () => ({ name: 'Host' }),
    });
    transfers.jobs = [{ phase: 'ended', request: { name: '图片'.repeat(50) + '.png', direction: 'upload', path: [] }, size: 42 }];
    transfers.render();
  })()`);
  await page.until(present('.transfer-feedback'), 'upload complete');
  assert.deepEqual(await page.eval(`(() => {
    const ball = document.querySelector('.transfer-trigger').getBoundingClientRect();
    const card = document.querySelector('.transfer-feedback');
    const [name, open, close] = card.children;
    return [!${portrait} || ball.width === ball.height, card.offsetWidth <= 300, open.textContent, open.clientHeight === close.clientHeight,
      close.getBoundingClientRect().right <= innerWidth, name.scrollWidth > name.clientWidth,
      getComputedStyle(name).textOverflow, getComputedStyle(name).whiteSpace];
  })()`), [true, true, portrait ? '打开' : 'Open', true, true, true, 'ellipsis', 'nowrap']);
  await activate(page, '.transfer-trigger');
  await settle(page);
  assert.ok(await page.eval(`(() => {
    const row = document.querySelector('.transfer-row');
    const panel = row.closest('.transfer-panel').getBoundingClientRect();
    return panel.bottom <= innerHeight && row.getBoundingClientRect().bottom <= Math.min(panel.bottom, row.parentElement.getBoundingClientRect().bottom);
  })()`), 'first task is fully visible without scrolling');
});

test('transfer center fits narrow and wide screens and never opens active HTML as a local document', { timeout: 60000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('zh-Hans', { portrait: true });
  await page.until(present('.terminal-portrait-row'), 'home');
  await page.eval(`(async () => {
    const { frameBar } = await import('/js/frames/app/frame.js');
    const { fileTransferView } = await import('/js/ui/transfer-list.js');
    const transfers = fileTransferView(null, {
      center: frameBar().transfers, retain() {}, connected: () => true, device: () => ({ name: 'SEAN_ASUS' }),
    });
    const request = name => ({ name, direction: 'download', path: [] });
    const localFile = async () => new Blob(['abc']);
    transfers.jobs = [
      { phase: 'receiving', request: request('Deskway-project-report-2026-final.html'), size: 129823479, done: 102431765 },
      { phase: 'ended', request: request('Report-测试.pdf'), localFile, size: 3 },
      { phase: 'ended', request: request('hello.html'), localFile, size: 3, browserDownload: true },
      { phase: 'ended', request: request('pending.zip'), localFile, size: 3, save() {} },
    ];
    transfers.render();
  })()`);
  await activate(page, '.transfer-trigger');
  for (const width of [390, 320, 1280]) {
    await page.metrics(width, 844, true, 1);
    await settle(page);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.transfer-panel, .transfer-row, .transfer-rows')]
      .filter(el => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > innerWidth).map(el => el.className)`), []);
  }
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.transfer-row')].map(el =>
    [el.querySelector('bdi').textContent, el.querySelector('.transfer-primary')?.textContent === '打开'])`),
    [['Deskway-project-report-2026-final.html', false], ['pending.zip', false], ['hello.html', false], ['Report-测试.pdf', true]]);
  await activate(page, '.transfer-clear');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.transfer-row bdi')].map(el => el.textContent)"),
    ['Deskway-project-report-2026-final.html', 'pending.zip']);
});

test('saving to Photos keeps cancelled downloads pending and records the actual destination', { timeout: 30000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await loadTerminalTool('zh-Hans', { portrait: true });
  await page.until(present('.terminal-portrait-row'), 'home');
  await page.eval(`(async () => {
    const { frameBar } = await import('/js/frames/app/frame.js');
    const { fileTransferView } = await import('/js/ui/transfer-list.js');
    const { chooseDownload } = await import('/js/session/download-file.js');
    const transfers = fileTransferView(null, {
      center: frameBar().transfers, retain() {}, connected: () => true, device: () => ({ name: 'Host' }),
    });
    const errors = ['AbortError', 'NotAllowedError'];
    const navigator = { canShare: () => true, async share() {
      if (errors.length) throw new DOMException('', errors.shift());
    } };
    window.downloads = [];
    for (const name of ['first.png', 'second.png']) {
      const target = await chooseDownload(name, { navigator, File }, { shareSize: 1 });
      const writer = target.open(1, () => downloads.push(name));
      writer.write(new Uint8Array([1]));
      transfers.jobs.push({ phase: 'ended', request: { name, direction: 'download' }, size: 1, ...writer.close() });
    }
    transfers.render();
  })()`);
  await activate(page, '.transfer-trigger');
  for (const expected of [['pending', 'pending'], ['browser', 'pending'], ['browser', 'done']]) {
    await activate(page, '.transfer-row[data-status=pending] > .icon');
    await activate(page, '.transfer-row[data-status=pending] .transfer-more:not([hidden]) button');
    await activate(page, '.transfer-trigger');
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.transfer-row')].map(row => row.dataset.status)"), expected);
  }
  assert.deepEqual(await page.eval('downloads'), ['second.png']);
});

test('paths the computer finds in a terminal become links to their preview or folder', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await loadTerminalTool();
  const result = await page.eval(`(async () => {
    const { installPathLinks } = await import('/js/tools/terminal/path-links.js');
    // A terminal of one line: "see ./build/app.log and ~/missing.txt or plain words".
    const line = 'see ./build/app.log and ~/missing.txt or plain words';
    const cell = (ch) => ({ getWidth: () => 1, getChars: () => ch });
    const term = { buffer: { active: { length: 1, getLine: (row) => row === 0 ? { length: line.length, isWrapped: false, getCell: (col) => cell(line[col]) } : undefined } },
      registerLinkProvider(provider) { this.provider = provider; return { dispose() {} }; } };
    const asked = [], opened = [];
    let cwd = '/first';
    installPathLinks(term, {
      context: () => [1, cwd],
      resolve: async (text) => { asked.push(text); return text.includes('missing') ? null : { kind: 'file', row: { preview: 'text' } }; },
      makeLink: (text, range, { resolved }) => ({ text, range, activate: () => opened.push([text, resolved.kind]) }),
    });
    const provide = () => new Promise((resolve) => term.provider.provideLinks(1, resolve));
    const links = await provide();
    links[0].activate();
    let synchronous = false;
    term.provider.provideLinks(1, matches => { synchronous = matches?.length === 1; });
    const cached = synchronous;
    cwd = '/second';
    await provide();
    return { cached, links: links.map(({ text, range }) => [text, range.start.x, range.end.x]), asked, opened };
  })()`);
  // A repaint answers immediately. A different working directory needs fresh results.
  assert.deepEqual(result, { cached: true, links: [['./build/app.log', 5, 19]],
    asked: ['./build/app.log', '~/missing.txt', './build/app.log', '~/missing.txt'], opened: [['./build/app.log', 'file']] });
});

test('Settings opens below the app bar and Back restores the workspace', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`document.querySelector('.app-bar-settings').click()`);
  await page.until(present('[data-page=settings] #settings:not([hidden])'), 'the settings page');
  const page_ = await page.eval(`(() => {
    const settings = document.querySelector('[data-page=settings]');
    const box = settings.getBoundingClientRect();
    const bar = document.querySelector('.app-bar').getBoundingClientRect();
    return { workspaceVisible: !!document.querySelector('.terminal-tool').getClientRects().length,
      under: box.top >= bar.bottom - 1,
      sections: [...settings.querySelectorAll('#settings-fields > section:not([hidden]) > h3')].map((title) => title.textContent),
      general: [...settings.querySelectorAll('#settings-fields > section:first-child .tip-text')].map((label) => label.textContent) };
  })()`);
  assert.deepEqual(page_, { workspaceVisible: false, under: true, sections: ['General', 'Notifications', 'Desktop', 'Shell', 'Text and history', 'Sidebar'],
    general: ['Language', 'Appearance', 'Layout'] });
  // A Desktop switch keeps the store it always had.
  await page.eval(`document.querySelector('#setting-sound-label').parentElement.querySelector('[role=switch]').click()`);
  assert.equal(await page.eval(`localStorage.getItem('deskway.sound')`), '0');
  await activate(page, '[data-page=settings] .title-back');
  await page.until(present('.terminal-tool .pane .xterm'), 'Back restores the terminal');
  assert.equal(await page.eval(`document.querySelector('.terminal-tool').dataset.tool`), 'terminal');
  assert.deepEqual(page.errors, []);
});

test('a locked computer asks for its password over its files, as over its terminals', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(present('.pane .xterm'), 'terminal');
  await page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace({ type: 'open', tool: 'files', computer: 'second', at: [btoa('projects')] }))`);
  await page.until(`document.querySelector('.terminal-tool').dataset.tool === 'files'`, 'Files on build-box');
  await page.eval('controllerShell.lock("second")');
  const card = '[data-tool-area=files] > .workspace-access:not([hidden])';
  await page.until(present(card + ' input'), 'the password over the files');
  await page.eval(`const field = document.querySelector('${card} input'); field.value = 'fixture'; field.form.requestSubmit()`);
  await page.until(`!document.querySelector('${card}')`, 'unlocked');
  assert.equal(await page.eval('controllerShell.events.filter(([, m]) => m.t === "workspace-unlock").map(([pc]) => pc).join()'), 'second');
  assert.deepEqual(page.errors, []);
});

// Portrait lists share the title area's actions. Selecting a filter narrows the list in place.
test('portrait tool headings offer search and filters without opening a computer', { timeout: 60000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 780, true, 1);
  await loadTerminalTool('en', { portrait: true });
  const openAt = (move) => page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace(${lit(move)}))`);
  const heading = '.workspace-heading:not([hidden])';
  const actions = heading + ' .heading-end';
  const search = actions + ' [aria-label=Search]';
  const filter = actions + ' .computer-filter';
  const menu = actions + ' .menu:popover-open';
  const filterTo = async (computer) => {
    await activate(page, filter);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(menu + ' .menu-item-label')})]
      .map((label) => label.textContent)`), ['All computers', 'Workstation', 'build-box', 'Backup computer', 'Empty computer', 'Old computer']);
    await clickSteady(page, `[...document.querySelectorAll('${menu} .menu-choice .menu-item')]
      .find(button => button.textContent === ${lit(computer)})`, tap);
    await page.until(present(filter + '[data-filtered]'), 'the filter is marked active');
    assert.equal(await page.eval(`document.querySelector(${lit(menu + ' [aria-checked=true] .menu-item-label')}).textContent`), computer);
    await activate(page, filter);
  };

  await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) => {
    setDevices(state.devices.map((device) => ({ ...device, displays: [
      { id: 'main', primary: true, x: 0, y: 0, w: 1280, h: 800 },
    ] })));
  })`);
  for (const [tool, title] of [['desktop', 'Desktop'], ['files', 'Files']]) {
    await openAt({ type: 'tool', tool });
    if (tool === 'files') await openAt({ type: 'all' });
    await page.until(present(filter), tool + ' filter');
    assert.deepEqual(await page.eval(`(() => {
      const heading = document.querySelector(${lit(heading)});
      return [heading.querySelector('h1').textContent,
        !!heading.querySelector('.title-back')?.getClientRects().length,
        heading.getBoundingClientRect().top >= document.querySelector('.app-bar').getBoundingClientRect().bottom,
        !!document.querySelector(${lit(search)})?.getClientRects().length];
    })()`), [title, true, true, false]);
    if (tool === 'desktop') {
      const wall = '[data-tool-area=desktop] .screen-wall';
      await page.until(`document.querySelectorAll('${wall} > section').length === 5`, 'all computers on the screen wall');
      await filterTo('Workstation');
      assert.deepEqual(await page.eval(`[...document.querySelectorAll('${wall} section')].map((section) => section.dataset.computer)`), ['first']);
      assert.equal(await page.eval(present('.terminal-tool[data-leaf]')), false);
      assert.ok(await page.clickText(wall + ' .card-open', 'Display'));
      await page.until(`!!document.querySelector('.workspace-portrait-bar')?.getClientRects().length &&
        document.querySelector('.app-bar').hidden`, 'pressing the display opens a desktop leaf');
    }
  }

  await page.until(present('.drive-row .entry-open'), 'the drives');
  assert.equal(await page.eval(`(() => {
    const row = document.querySelector('.drive-row:not(.drive-away)');
    const left = selector => row.querySelector(selector).getBoundingClientRect().left;
    return Math.round(left('.files-label svg') - left('.files-meta'));
  })()`), 0, 'the drive icon and its space share the card edge');
  await filterTo('Workstation');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.drives-table section')].map((section) => section.dataset.computer)`), ['first']);
  assert.equal(await page.eval(present('[data-tool-area=files] .files-row')), false);
  await tap(page, await centre(page, '.drives-table .drive-row .files-label svg'));
  await page.until(present('[data-tool-area=files] .files-row'), 'pressing the drive opens the folder');
  await page.until(present('.files-bar [aria-label=Search]'), 'search on the folder card');
  // A tool chosen by hand shows all computers (docs/design.md, Places): the filter set in Files does not follow.
  await openAt({ type: 'tool', tool: 'terminal' });
  await page.until(present('.terminal-tool[data-portrait-view=home] .terminal-portrait-row'), 'switching from Files shows the terminal list');
  assert.equal(await page.eval(present(filter + '[data-filtered]')), false, 'all computers');
  assert.equal(await page.eval(`document.querySelector('.app-bar').hidden`), false);
  assert.ok(await page.eval(`[...document.querySelectorAll('.terminal-portrait-row')].some((row) => row.textContent.includes('Check logs'))`), 'other computers\' terminals listed');
  assert.deepEqual(page.errors, []);
});

// Every tool shows in the one view frame, in its one card or its set of cards; the frame and cards follow the layout,
// never the tool (frames/workspace/view-frame.js). A tool that draws its own frame, or shows outside the two, fails here.
test('every tool shows in the view frame: carved only when installed, cards in landscape, full screen in portrait', { timeout: 120000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const openAt = (move) => page.eval(`import('/js/frames/workspace/page.js').then(({ openWorkspace }) => openWorkspace(${lit(move)}))`);
  const views = [
    ['files', { type: 'open', tool: 'files', computer: 'first' }, 'single'], ['files', { type: 'all' }, 'set'],
    ['desktop', { type: 'open', tool: 'desktop', computer: 'first' }, 'single'], ['desktop', { type: 'all' }, 'set'],
  ];
  const measure = (tool) => page.eval(`JSON.stringify((() => {
    const area = document.querySelector('[data-tool-area=${tool}]:not([hidden])');
    const outer = area.closest('#pane-area, .view-frame'), frame = getComputedStyle(outer), around = getComputedStyle(outer.parentElement);
    const edge = getComputedStyle(outer, '::after');
    const shown = [...area.children].filter((el) => !el.hidden && getComputedStyle(el).display !== 'none');
    const card = area.querySelector(':scope > .view-single:not([hidden]) > .view-card');
    return {
      kinds: shown.map((el) => ['view-single', 'view-set', 'workspace-access'].find((name) => el.classList.contains(name)) ?? el.className),
      plain: shown.filter((el) => !el.classList.contains('workspace-access')).every((el) => { const s = getComputedStyle(el); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.borderTopWidth === '0px'; }),
      carved: parseFloat(frame.borderTopLeftRadius) > 0 && frame.backgroundColor !== around.backgroundColor,
      edge: edge.display === 'none' ? null : { clip: edge.clipPath, shadow: edge.boxShadow },
      card: card && parseFloat(getComputedStyle(card).borderTopLeftRadius) > 0 && getComputedStyle(card).borderTopWidth === '1px',
      // Every surface is one of the levels (styles/tokens.css --level-*), whichever tool draws it.
      levels: (() => {
        const level = (name) => { const probe = document.createElement('i'); probe.style.background = 'var(--' + name + ')'; area.append(probe); const c = getComputedStyle(probe).backgroundColor; probe.remove(); return c; };
        const cards = [...area.querySelectorAll(':scope > .view-single:not([hidden]) > .view-card, :scope > .view-set:not([hidden]) .list, :scope > .view-set:not([hidden]) .empty')]
          .filter((el) => !el.parentElement.closest('.list, .view-card'));
        return { cards: cards.every((el) => getComputedStyle(el).backgroundColor === level('level-card')), gutter: frame.backgroundColor === level('shell-gutter') };
      })(),
    };
  })())`);
  for (const [mode, setup, carved, cards] of [
    ['portrait', async () => { await page.metrics(390, 780, true, 1); await loadTerminalTool('en', { portrait: true }); }, false, false],
    ['in a page', async () => { await page.metrics(1280, 720, false, 1); await loadTerminalTool('en', { portrait: false }); }, false, true],
    ['installed', async () => { await emulateTitleBar(page, { overlay: true }); await page.metrics(1280, 720, false, 1); await loadTerminalTool('en', { portrait: false }); await insets(page, { right: 140, height: 32 }); }, true, true],
  ]) {
    await setup();
    await page.until(`!!window.controllerShell`, 'workspace');
    for (const [tool, move, kind] of views) {
      await openAt(move.type === 'all' ? { type: 'tool', tool } : move);
      await page.until(`!document.querySelector('[data-tool-area=${tool}]').hidden`, `${tool} in ${mode}`);
      await settle(page);
      const seen = JSON.parse(await measure(tool));
      const label = `${mode}: ${tool} ${JSON.stringify(move)}`;
      assert.deepEqual(seen.kinds.filter((name) => name !== 'workspace-access'), [`view-${kind}`], label);
      assert.equal(seen.plain, true, `${label}: the tool draws no frame of its own`);
      assert.equal(seen.carved, carved, `${label}: carved`);
      if (carved) {
        assert.equal(seen.edge.clip, 'inset(10px 0px 0px)', label);
        assert.match(seen.edge.shadow, / 0px 0px [1-9]\d*px 0px inset$/, `${label}: even inset on all four edges`);
      } else assert.equal(seen.edge, null, label);
      if (kind === 'single') assert.equal(seen.card, cards, `${label}: its card`);
      if (cards) assert.equal(seen.levels.cards, true, `${label}: its cards at the card level`);
      if (carved) assert.equal(seen.levels.gutter, true, `${label}: the shared terminal gutter`);
    }
  }
  assert.deepEqual(page.errors, []);
});

// One terminal item everywhere it is listed (ui/terminal/shell/sidebar.js): grouped, its ⋯ moves it between groups;
// by status, where no group shows, it does not.
test('a terminal is the same item in every sidebar, its group actions only where groups show', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool('en');
  await page.until(present('.group-sidebar-row .group-sidebar-terminal'), 'terminal items');
  const menuOf = async (title) => {
    await page.eval((name) => {
      const row = [...document.querySelectorAll('.group-sidebar-row')].find((r) => r.textContent.includes(name));
      row.querySelector('.terminal-actions button[aria-label], .icon-button-compact[aria-label]').click();
    }, title);
    await page.until(`!!document.querySelector('.menu:popover-open .menu-item, .menu:not([hidden]) .menu-item')`, 'its menu');
    const items = await page.eval(`[...document.querySelectorAll('.menu:popover-open .menu-item, .menu:not([hidden]) .menu-item')].map((e) => e.textContent)`);
    await page.eval(`import('/js/ui/menu.js').then(({ closeDropdown }) => closeDropdown())`);
    return items;
  };
  const grouped = await menuOf('Build');
  assert.ok(grouped.includes('Move to group'), `grouped: ${grouped}`);
  await page.eval(`(() => { const mode = [...document.querySelectorAll('#group-sidebar button[aria-pressed]')].find((b) => /status|group/i.test(b.getAttribute('aria-label') ?? '')); if (mode && mode.getAttribute('aria-pressed') !== 'true') mode.click(); })()`);
  await page.until(`document.querySelector('#group-sidebar').dataset.view === 'status'`, 'by status');
  const byStatus = await menuOf('Build');
  assert.deepEqual(byStatus, grouped.filter((label) => !['Move to group', 'Remove from custom group'].includes(label)), 'by status, no group actions');
});

// Every signal is one control (ui/computer-status.js latency), pressed for itself wherever it stands: a real pointer on
// any signal in sight, in both layouts and every tool, opens the live connection panel while the computer has a WebRTC
// connection, and otherwise says the round trip. Landscape lists the computers beside the view, so the bar shows no
// signal of its own; under the pointer a computer's row keeps its signal, still pressable.
test('every signal in sight answers a real press, in both layouts and every tool', { timeout: 180000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const signals = () => page.eval(`[...document.querySelectorAll('.lat')].filter(el => el.offsetWidth)
    .flatMap(el => [...el.querySelectorAll('.signal, .lat-ms, .kept-mark')].filter(part => part.offsetWidth)
      .map(part => {
        const r = part.getBoundingClientRect();
        return { at: [r.left + r.width / 2, r.top + r.height / 2], live: el.ariaHasPopup === 'dialog' };
      }))`);
  for (const [width, height, touch, portrait] of [[1280, 800, false, false], [390, 844, true, true]]) {
    await page.metrics(width, height, touch, 1);
    await loadTerminalTool('en', { portrait });
    if (!portrait) assert.equal(await page.eval(`!!document.querySelector('.app-bar .connection-slot')?.getClientRects().length`), false, 'no signal in the landscape bar');
    // Keep one link live and let the other go stale before pressing. A link that goes stale
    // during a press closes its live panel, sometimes before the next frame.
    await page.eval("controllerShell.health('first')");
    await page.until(`import('/js/session/computers.js').then(({ pageComputers }) =>
      pageComputers.link('first')?.status.rtt === 12 && pageComputers.link('second')?.status.stale)`, 'live and stale signals');
    let pressed = 0;
    for (const tool of ['terminal', 'desktop', 'files']) {
      await page.eval(`import('/js/frames/workspace/open.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: '${tool}' }))`);
      if (!touch) await hover(page, [1, 1]);
      await settle(page);
      const original = await signals();
      for (const [index, target] of original.entries()) {
        let { at, live } = target;
        // A portrait Files group can extend below the viewport. Reach the next
        // computer as a user would before measuring its touch target.
        if (touch && (at[1] >= height || at[1] < 0)) {
          await page.eval(`[...document.querySelectorAll('.lat')].filter(el => el.offsetWidth)
            .flatMap(el => [...el.querySelectorAll('.signal, .lat-ms, .kept-mark')].filter(part => part.offsetWidth))
            [${index}].scrollIntoView({ block: 'center' })`);
          await settle(page);
          at = (await signals())[index].at;
        }
        if (!touch) {
          await hover(page, at);
          await settleFrames(page);
          assert.deepEqual(await signals(), original, tool + ' hover keeps the original targets');
        }
        await (touch ? tap : click)(page, at);
        const answer = live ? '.connection-panel .connection-details' : '.text-tip[role=status]:not([hidden])';
        await page.until(present(answer), `${tool} ${at} opens ${answer}`);
        await page.eval(`import('/js/frames/app/connection-panel.js').then(({ closeConnection }) => closeConnection())`);
        await page.eval(`document.querySelector('.text-tip[role=status]')?.setAttribute('hidden', '')`);
        pressed++;
      }
    }
    assert.ok(pressed > 0, 'some signals were pressed');
  }
});

const settleFrames = (page) => page.eval('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');

test('a folded sidebar shows no stray menu', async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool('en');
  await controlsOf(page, false)('#group-toggle');
  await page.until(`document.querySelector('#group-sidebar').classList.contains('sidebar-compact')`, 'folded');
  assert.equal(await page.eval(`[...document.querySelectorAll('#group-sidebar .terminal-actions')].some((el) => el.getClientRects().length)`), false, 'no terminal ⋯ on the chips');
  await openAllComputers(page, false, WEB_TEXTS.en['terminal.computerFilter']);
});

// A page opened from the workspace (a computer's details from its menu, Settings) is a step of its own: its Back, and
// the browser's, return to the workspace as it was (docs/design.md, Back).
test('a page opened from the workspace returns to it', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadControllerWindows();
  await page.eval(`import('/js/frames/workspace/open.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: 'files' }))`);
  await page.until(`document.querySelector('.terminal-tool:not([hidden])')?.dataset.tool === 'files'`, 'Files');
  const inFiles = `document.querySelector('#app > .terminal-tool:not([hidden])')?.dataset.tool === 'files'`;
  for (const [open, back] of [
    [`import('/js/frames/app/state.js').then(({ state, navigate }) => navigate('detail', state.devices[0].id))`, `document.querySelector('[data-page=detail] .title-back').click()`],
    [`import('/js/frames/workspace/open.js').then(({ openSettings }) => openSettings())`, `history.back()`],
  ]) {
    await page.eval(open);
    await page.until(`!!document.querySelector('#app > .page .title-back')`, 'the page');
    await page.eval(back);
    await page.until(inFiles, 'back in Files');
  }
});

// + stands one step (--s3) from the last tab to its icon, in a page and in an installed window alike.
test('the new-terminal button stands one step from the last tab, on their middle line, in every window', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const overlay of [false, true]) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(1280, 800, false, 1);
    await loadTerminalTool('en');
    if (overlay) await insets(page, { x: 0, right: 138, height: 33 });
    await page.until(present('.app-bar .tab'), 'tabs');
    const gap = await page.eval(`(() => {
      const last = [...document.querySelectorAll('.app-bar .tab')].filter((tab) => tab.getClientRects().length).at(-1).getBoundingClientRect();
      return Math.round(document.querySelector('#add svg').getBoundingClientRect().left - last.right);
    })()`);
    assert.equal(gap, 12, overlay ? 'installed window' : 'page');
    // And on the tabs' middle line.
    assert.ok(await page.eval(`(() => { const middle = (el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
      const tab = [...document.querySelectorAll('.app-bar .tab')].find((el) => el.getClientRects().length);
      return Math.abs(middle(document.querySelector('#add')) - middle(tab)) <= 0.5; })()`), (overlay ? 'installed window' : 'page') + ': + on the tabs\' middle line');
    await clear();
  }
});

// A menu draws a line only between choices (ui/menu.js), and a row with no menu shows no ⋯ (a computer's screens).
test('tab context menu does not restart the tab preview', async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool('en');
  const tab = '#tabs .tab-title';
  const preview = "document.querySelector('#tab-preview').matches(':popover-open')";
  await page.until(present(tab), 'terminal tab');
  await click(page, await hover(page, tab), 'right');
  const item = '#tabs .point-menu:popover-open .menu-item';
  await page.until(present(item), 'tab context menu');
  await hover(page, item);
  await page.eval('new Promise(resolve => setTimeout(resolve, 1400))');
  assert.equal(await page.eval(preview), false);
  await page.eval("import('/js/ui/menu.js').then(m => m.closeDropdown())");
  await hover(page, tab);
  await page.until(preview, 'hover previews resume after dismissal');
});

test('menus have no stray line and screen rows share actions with right click', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool('en');
  await page.until(present('.group-sidebar-row .group-sidebar-terminal'), 'terminal items');
  await page.eval(`(() => { const mode = [...document.querySelectorAll('#group-sidebar button[aria-pressed]')].find((b) => /status|group/i.test(b.getAttribute('aria-label') ?? '')); if (mode && mode.getAttribute('aria-pressed') !== 'true') mode.click(); })()`);
  await page.until(`document.querySelector('#group-sidebar').dataset.view === 'status'`, 'by status');
  await page.eval(`[...document.querySelectorAll('.group-sidebar-row')].find((r) => r.textContent.includes('Build')).querySelector('.terminal-actions button').click()`);
  await page.until(`!!document.querySelector('.menu:popover-open .menu-item')`, 'its menu');
  assert.deepEqual(await page.eval(`(() => { const items = [...document.querySelector('.menu:popover-open').children].filter((el) => el.matches('.menu-item, .menu-sep'));
    return [items[0].className.includes('menu-item'), items.at(-1).className.includes('menu-item'), items.some((el, i) => el.matches('.menu-sep') && items[i + 1]?.matches('.menu-sep'))]; })()`), [true, true, false]);
  await page.eval(`import('/js/ui/menu.js').then(({ closeDropdown }) => closeDropdown())`);
  await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) => setDevices(state.devices.map((device) => ({ ...device, displays: [
    { id: 'a', primary: true, x: 0, y: 0, w: 1280, h: 800 }, { id: 'b', x: 1280, y: 0, w: 1280, h: 800 }] }))))`);
  await page.eval(`import('/js/frames/workspace/open.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: 'desktop' }))`);
  await page.until(`[...document.querySelectorAll('#group-sidebar .side-row[data-item]')].some((row) => row.getClientRects().length)`, 'the screens in the sidebar');
  const row = `[...document.querySelectorAll('#group-sidebar .side-row[data-item]')].find((r) => r.getClientRects().length)`;
  const box = await page.eval(`(() => { const r = (${row}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await hover(page, box);
  assert.equal(await page.eval(`[...(${row}).querySelectorAll('.side-actions button')].some((button) => button.getClientRects().length && !button.closest('[hidden]'))`), true, 'screen menu');
  const labels = () => page.eval("[...document.querySelectorAll('.menu:popover-open .menu-item')].map(b => b.textContent)");
  await click(page, box, 'right');
  const right = await labels();
  assert.equal(right.length, 3);
  await page.eval("import('/js/ui/menu.js').then(m => m.closeDropdown())");
  await page.eval(`(${row}).querySelector('.side-actions .dropdown > button').click()`);
  assert.deepEqual(await labels(), right);
});

test('split pane label icons match main and Host Shell', { timeout: 90000 }, async t => {
  const { page, loadShell, loadTerminalTool } = await launch(t);
  const measure = async () => {
    await page.until(present('.pane.focused [data-pane-action=zoom_pane]'), 'split heading');
    await settle(page);
    return page.eval(`['right','down','pane_more','zoom_pane','close_pane'].map(action => {
      const button = document.querySelector('.pane.focused [data-pane-action=' + action + ']');
      const size = el => { const { width, height } = el.getBoundingClientRect(); return [width, height]; };
      return [...size(button), ...size([...button.querySelectorAll('svg')].find(svg => size(svg)[0]))];
    })`);
  };
  const rows = [1, 2].map(id => ({ id, number: id, attached: true, here: true, group: 'ws:home' }));
  const layout = { selected: '1', waiting: [], tabs: [
    { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
  ] };
  for (const appearance of ['light', 'dark']) {
    await loadShell({ width: 1280, height: 800, rows, shell: { appearance, saved: { version: 1, epoch: 'epoch', layout } } });
    const host = await measure();
    for (const overlay of [false, true]) {
      const clear = await emulateTitleBar(page, { overlay });
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: appearance }] });
      await page.metrics(1280, 800);
      await loadTerminalTool('en', { example: 'split-' + appearance + '-' + overlay });
      if (overlay) await insets(page, { right: 138, height: 40 });
      await page.until(present('.pane.focused .xterm'), 'terminal');
      await activate(page, '.pane.focused [data-pane-action=right]');
      await page.until(present('#terminal-computer-dialog[open] .list-row'), 'choose computer');
      await activate(page, '#terminal-computer-dialog[open] .list-row');
      const actual = await measure();
      // main web/static/shell.css uses design.css --h-inline-icon and --s3.
      actual.forEach((sizes, i) => sizes.forEach((size, j) => {
        for (const expected of [j < 2 ? 18 : 12, host[i][j]])
          assert.ok(Math.abs(size - expected) <= .5, JSON.stringify({ appearance, overlay, actual, host }));
      }));
      await clear();
    }
  }
  assert.deepEqual(page.errors, []);
});

test('a shell that marks its commands gets a bar per command, its menu and the pinned prompt', { timeout: 60000 }, async (t) => {
  for (const phone of [false, true]) {
    const { page, loadTerminalTool } = await launch(t);
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    if (phone) await clickSteady(page, "document.querySelector('.terminal-portrait-row .list-row')", tap);
    await page.until("controllerShell.attached.length && !!document.querySelector('.pane.focused .xterm-screen')", 'attached terminal');
    const A = '\\x1b]133;A\\x07$ \\x1b]133;B\\x07', C = '\\x1b]133;C\\x07', D = (code) => `\\x1b]133;D;${code}\\x07`;
    const session = `\\x1b[2J\\x1b[H${A}true${C}\\r\\nfine${D(0)}\\r\\n${A}false${C}\\r\\nbroken${D(1)}\\r\\n${A}`;
    await page.eval(`controllerShell.output('first', '${session}')`);
    await page.until("document.querySelectorAll('.pane.focused .command-mark').length === 2", 'two command bars');
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.pane.focused .command-mark')].map(bar => bar.classList.contains('failed'))"), [false, true]);
    await page.eval("document.querySelector('.pane.focused .command-mark.failed').click()");
    await page.until(present('.menu:popover-open'), 'command menu');
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.menu:popover-open .menu-item-label, .menu:popover-open .menu-label')].map(e => e.textContent)"),
      ['Failed · exit code 1', 'Copy command', 'Copy output', 'Put at prompt']);
    await page.eval("document.querySelector('.menu:popover-open').hidePopover()");
    // Many lines later the prompt of the command being read stays at the top.
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\\r\\n');
    await page.eval(`controllerShell.output('first', 'ls${C}\\r\\n${lines}${D(0)}\\r\\n${A}')`);
    await page.eval("document.querySelector('.pane.focused .xterm').dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true }))");
    await page.until("!document.querySelector('.pane.focused .command-pinned').hidden", 'pinned prompt');
    assert.equal(await page.eval("document.querySelector('.pane.focused .command-pinned').textContent"), '$ ls');
    assert.deepEqual(page.errors, []);
  }
});

for (const portrait of [false, true]) test('one image batch has one notice and one history row in ' + (portrait ? 'portrait' : 'landscape'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(portrait ? 360 : 1280, 800, portrait, 1);
  await loadTerminalTool('zh-Hans', { portrait, example: 'mac-images' });
  if (portrait) await clickSteady(page, "document.querySelector('.terminal-portrait-row .list-row')", tap);
  await page.until(present('.pane.focused .xterm'), 'terminal');
  if (portrait) await page.until(present('.kb-action[aria-label="图片"]:enabled'), 'image picker');
  await page.eval(`(async () => {
    const { FileTransfers } = await import('/js/session/file-transfers.js');
    const offer = FileTransfers.prototype.offer;
    FileTransfers.prototype.offer = function(job) {
      window.transfer = this;
      return offer.call(this, job);
    };
    const data = new DataTransfer();
    for (const name of ['first.png', 'second.png']) data.items.add(new File(['image'], name, { type: 'image/png' }));
    const picker = document.querySelector('#pane-area input[accept^=".png"]');
    picker.click = () => {};
    if (${portrait}) {
      document.querySelector('.kb-action[aria-label="图片"]').click();
      picker.files = data.files;
      picker.dispatchEvent(new Event('change'));
    } else {
      document.querySelector('.pane.focused .xterm-helper-textarea').dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }
  })()`);
  await page.until("window.transfer?.current?.phase === 'offered'", 'first image');
  const check = () => page.eval(`[document.querySelectorAll('.transfer-feedback').length,
    document.querySelectorAll('.transfer-list').length, document.querySelectorAll('.transfer-trigger:not([hidden])').length,
    document.querySelector('.transfer-count').hidden]`);
  assert.deepEqual(await check(), [1, 0, 1, true]);
  await page.eval('transfer.end(transfer.current)');
  await page.until("document.querySelector('.transfer-feedback .x-pct')?.textContent === '50%'", 'batch progress');
  assert.deepEqual(await check(), [1, 0, 1, true]);
  await capture(page, 'image-progress-' + (portrait ? 'portrait' : 'desktop'));
  assert.ok(await page.eval(`(() => {
    const card = document.querySelector('.transfer-feedback');
    const rect = card.getBoundingClientRect();
    const trigger = document.querySelector('.transfer-trigger').getBoundingClientRect();
    const pad = document.querySelector('.keypad')?.getBoundingClientRect();
    return card.scrollWidth <= card.clientWidth && rect.left >= 0 && rect.right <= innerWidth
      && (rect.bottom <= trigger.top || rect.top >= trigger.bottom)
      && (!pad?.height || Math.max(rect.bottom, trigger.bottom) <= pad.top);
  })()`), 'feedback clears the trigger and keyboard');
  await page.eval('transfer.end(transfer.current)');
  assert.deepEqual(await check(), [1, 0, 1, true]);
  assert.equal(await page.eval("document.querySelector('.transfer-feedback').innerText.trim()"), WEB_TEXTS['zh-Hans']['terminal.imageSent']);
  await capture(page, 'image-sent-' + (portrait ? 'portrait' : 'desktop'));
  await activate(page, '.transfer-trigger');
  await page.until(present('.transfer-panel:popover-open .transfer-row'), 'history');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.transfer-row bdi')].map(el => el.textContent)`),
    [WEB_TEXTS['zh-Hans']['terminal.images']]);
  assert.equal(await page.eval("document.querySelectorAll('.transfer-feedback, .transfer-row .transfer-primary').length"), 0);
  assert.deepEqual(page.errors, []);
});

test('a slow clipboard upload shows acknowledged bytes and leaves the terminal interactive', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'mac-images' });
  await page.until(present('.pane.focused .xterm'), 'terminal');
  await page.eval(`(async () => {
    const { FileTransfers } = await import('/js/session/file-transfers.js');
    const offer = FileTransfers.prototype.offer;
    FileTransfers.prototype.offer = function(job) {
      window.transfer = this;
      return offer.call(this, job);
    };
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(4 << 20)], 'large.png', { type: 'image/png' }));
    const field = document.querySelector('.pane.focused .xterm-helper-textarea');
    field.focus();
    window.pasteLarge = () => field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    pasteLarge();
  })()`);
  await page.until("window.transfer?.current?.phase === 'offered'", 'image offered');
  await page.eval('transfer.moved(transfer.current, 1 << 20)');
  const card = '.transfer-feedback';
  await page.until("document.querySelector('.transfer-feedback .x-pct')?.textContent === '25%'", 'image progress visible');
  assert.equal(await page.eval("document.querySelectorAll('.transfer-feedback, .transfer-list').length"), 1);
  assert.equal(await page.eval("document.querySelector('.transfer-trigger').style.getPropertyValue('--received')"), '25%');
  assert.equal(await page.eval(`document.querySelector('${card} .x-pct').textContent`), '25%');
  const { key } = keyboardOf(page);
  await key('KeyA', { text: 'a' });
  await key('Enter');
  await page.until("controllerShell.keys.join('') === 'a\\r'", 'input reaches the host before upload finishes');
  assert.ok(await page.clickText(card + ' button', 'Cancel'));
  await page.until("transfer.current?.phase === 'stopping'", 'upload cancelled');
  await page.eval("transfer.end(transfer.current, 'cancelled')");
  assert.equal(await page.eval("document.querySelectorAll('.transfer-feedback').length"), 0);
  assert.equal(await page.eval("controllerShell.keys.join('')"), 'a\r');
  await page.eval('pasteLarge()');
  await page.until("transfer.current?.phase === 'offered'", 'second image');
  await page.eval("transfer.end(transfer.current, 'io')");
  await page.until(present('.transfer-feedback[data-status=failed]'), 'one failure');
  assert.equal(await page.eval("document.querySelectorAll('.transfer-feedback, .transfer-list').length"), 1);
  assert.ok(await page.clickText(card + ' button', WEB_TEXTS.en['common.retry']));
  await page.until("transfer.current?.phase === 'offered'", 'retry');
  assert.equal(await page.eval("controllerShell.keys.join('')"), 'a\r');
  await page.eval('transfer.end(transfer.current)');
  await page.until("controllerShell.keys.join('').includes('/tmp/images/')", 'retry inserts path');
  assert.equal(await page.eval("document.querySelector('.transfer-feedback').textContent"), WEB_TEXTS.en['terminal.imageSent']);
  assert.deepEqual(page.errors, []);
});

test('desktop terminal uploads local clipboard images before inserting the Mac path', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'mac-images' });
  await page.until(present('.pane.focused .xterm'), 'terminal');
  await page.eval(`(async () => {
    const { FileTransfers } = await import('/js/session/file-transfers.js');
    window.uploads = [];
    FileTransfers.prototype.uploadTree = ([item], batch) => uploads.push({ item, batch });
    window.png = new File(['image'], 'clipboard.png', { type: 'image/png' });
    window.addEventListener('paste', event => {
      if (!event.isTrusted) return;
      const data = new DataTransfer();
      if (!window.textOnly) data.items.add(png);
      data.setData('text/plain', 'hello');
      Object.defineProperty(event, 'clipboardData', { value: data });
    }, true);
    Object.defineProperty(navigator, 'clipboard', { value: { read: async () => [new ClipboardItem({ 'image/png': png })] } });
    document.querySelector('.pane.focused .xterm-helper-textarea').focus();
  })()`);
  const { key } = keyboardOf(page);
  const output = () => page.eval("controllerShell.keys.join('')");
  let expected = '';
  for (const [action, modifiers] of Object.entries({ 'Ctrl+V': 2, 'Alt+V': 1, 'Ctrl+Shift+V': 10, menu: null })) {
    if (action === 'menu') {
      await click(page, await centre(page, '.pane.focused .xterm-screen'), 'right');
      assert.equal(await page.clickText('#terminal-context-menu button', 'Paste'), true);
    } else {
      await key('KeyV', { modifiers });
    }
    await page.until('uploads.length', 'image upload ' + action);
    assert.equal(await output(), expected);
    const name = await page.eval(`(() => {
      const { item, batch } = uploads.shift();
      batch.complete();
      return item.file.name;
    })()`);
    expected += '/tmp/images/' + name;
    await page.until(`controllerShell.keys.join('').includes(${lit(name)})`, 'path inserted');
    assert.equal(await output(), expected);
  }
  await page.eval("window.textOnly = true; navigator.clipboard.read = async () => [new ClipboardItem({ 'text/plain': new Blob(['hello'], { type: 'text/plain' }) })]");
  await key('KeyV', { modifiers: 10 });
  await page.until("controllerShell.keys.join('').endsWith('hello')", 'normal paste still inserts text');
  await key('KeyV', { modifiers: 2 });
  await page.until("controllerShell.keys.join('').endsWith('\\x16')", 'remote paste preserved');
  await page.eval(`(() => {
    controllerShell.list('first', { rows: [{ id: 1, program: undefined }, { id: 2 }] });
    navigator.clipboard.read = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
    window.textOnly = false;
  })()`);
  await settle(page);
  await key('KeyV', { modifiers: 2 });
  await page.until('uploads.length', 'Ctrl+V without clipboard permission or a detected program');
  assert.equal(await output(), expected + 'hello\x16');
  await page.eval('uploads.shift().batch.complete("cancelled")');
  await page.eval(`(() => {
    const data = new DataTransfer();
    data.items.add(png);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await page.until('uploads.length', 'native image paste');
  assert.equal(await page.clickText('.group-sidebar-terminal', 'Run tests'), true);
  await page.until("document.querySelector('.pane.focused .pane-label')?.textContent.includes('Run tests')", 'other terminal');
  await page.eval('uploads.shift().batch.complete()');
  assert.equal(await output(), expected + 'hello\x16');
  assert.deepEqual(page.errors, []);
});
