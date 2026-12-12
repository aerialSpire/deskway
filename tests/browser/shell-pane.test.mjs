import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click } from '../browser-input.mjs';
import { centre, HOST_TEXTS, hover, lit } from '../e2e/harness.mjs';
import { TERMINAL_FRAME } from '../../web/static/js/core/proto.js';
import { launch, assertTypingFocus, capture, mouseReporting, homeGroup, visible, hostWindow } from './harness.mjs';

const hostTerminalTyping = '.pane.focused .xterm-helper-textarea';

const group = { id: 'ws:fixture', kind: 'workspace', name: 'Workbench' };

test('host pane shows replay progress and keeps focus through the last draw', { timeout: 30000 }, async (t) => {
  const { page, loadShell } = await launch(t);
  const card = '.pane-body > .terminal-opening';
  const emulator = '.pane.focused .emulator';
  const source = 'bridge.findLast(({ cmd }) => cmd === "connect").id';
  for (const appearance of ['light', 'dark']) {
    await loadShell({ width: 940, height: 580, shell: { appearance },
      rows: [{ id: 1, title: 'Build', cwd: 'C:\\Projects\\Workbench', group: group.id }], groups: [group] });
    const link = await page.eval(source);
    const reply = (frame) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(frame))})`);
    await page.eval(`terminalConnected(${lit(link)})`);
    await reply({ t: 'bound', id: 1, number: 1, shell: 'PowerShell' });
    await reply({ t: 'attach-ready', id: 1 });
    await reply({ t: 'opened', id: 1, number: 1, replay: 128 * 1024 });
    await click(page, await centre(page, emulator));
    await assertTypingFocus(page, hostTerminalTyping);
    const bytes = Buffer.from('Build output\r\n'.repeat(4096).slice(0, 3 * TERMINAL_FRAME));
    for (let start = 0; start < bytes.length; start += TERMINAL_FRAME) {
      const chunk = bytes.subarray(start, start + TERMINAL_FRAME).toString('base64');
      await page.eval(`terminalMessage(${lit(link)}, true, ${lit(chunk)})`);
    }
    await page.until(`getComputedStyle(document.querySelector(${lit(card)})).opacity === '1'`, 'opening card after its delay');
    assert.deepEqual(await page.eval(`(() => {
      const bar = document.querySelector(${lit(card + ' progress')});
      const screen = document.querySelector(${lit(emulator)});
      return [bar.value, bar.max, getComputedStyle(screen).opacity, getComputedStyle(screen).visibility];
    })()`), [bytes.length, 128 * 1024, '0', 'visible']);
    await capture(page, 'shell-loading-' + appearance);

    await page.eval(`(async () => {
      const { Terminal } = await import('./vendor/xterm.mjs');
      const write = Terminal.prototype.write;
      const last = 'Finished restoring history';
      let left = ${lit(128 * 1024 - bytes.length)};
      const frame = (text) => terminalMessage(${lit(link)}, true, btoa(text));
      while (left > ${lit(TERMINAL_FRAME)}) { frame(' '.repeat(${lit(TERMINAL_FRAME)})); left -= ${lit(TERMINAL_FRAME)}; }
      Terminal.prototype.write = function (bytes, done) {
        Terminal.prototype.write = write;
        window.drawHistory = () => write.call(this, bytes, done);
      };
      frame(' '.repeat(left - last.length - 2) + '\\r\\n' + last);
    })()`);
    assert.equal(await page.eval(`document.querySelector(${lit(card + ' .terminal-opening-body > span')}).textContent`),
      HOST_TEXTS.en['terminal.openDraw']);
    await assertTypingFocus(page, hostTerminalTyping);
    await page.eval('drawHistory()');
    await page.until(`!document.querySelector(${lit(card)}) &&
      document.querySelector(${lit(emulator + ' .xterm-rows')})?.textContent.includes('Finished restoring history')`, 'history is visible');
    assert.equal(await page.eval(`getComputedStyle(document.querySelector(${lit(emulator)})).opacity`), '1');
    await assertTypingFocus(page, hostTerminalTyping);
  }
  assert.deepEqual(page.errors, []);
});

test('a new host terminal finishes before its delayed opening card is visible', { timeout: 30000 }, async (t) => {
  const { page, loadShell } = await launch(t);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await loadShell({ width: 800, height: 500, rows: [] });
  assert.deepEqual(await page.eval(`(async () => {
    const { id } = bridge.find(({ cmd }) => cmd === 'connect');
    await terminalConnected(id);
    terminalMessage(id, false, ${lit(lit({ t: 'bound', id: 1, number: 1 }))});
    const card = document.querySelector('.terminal-opening');
    const animation = card?.getAnimations().find(({ animationName }) => animationName === 'terminal-opening-in');
    animation?.pause();
    if (animation) animation.currentTime = 0;
    const opacity = card && getComputedStyle(card).opacity;
    const { delay, duration } = animation?.effect.getTiming() ?? {};
    terminalMessage(id, false, ${lit(lit({ t: 'opened', id: 1, number: 1, replay: 0 }))});
    return [opacity, delay > 0, duration, !!document.querySelector('.terminal-opening')];
  })()`), ['0', true, 0, false]);
  assert.deepEqual(page.errors, []);
});

test('the static Shell spinner leaves on the first list, locked or unavailable status', { timeout: 30000 }, async (t) => {
  const { page, loadSettings } = await launch(t);
  for (const [rows, locked, status] of [
    [[{ id: 1 }], false, ''], [null, true, 'terminal.window_locked'], [null, false, 'terminal.window_unavailable'],
  ]) {
    await loadSettings('en', 800, 500);
    assert.equal(await page.eval(`(async () => {
      const html = await (await fetch(location.href)).text();
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      return parsed.querySelector('#shell-loading').textContent;
    })()`), HOST_TEXTS.en['panel.loading']);
    assert.equal(await page.eval("document.querySelector('#shell-loading').textContent"), HOST_TEXTS.en['panel.loading']);
    await page.eval(`setTerminalStatus(${lit(rows)}, ${lit(locked)}, 'epoch')`);
    assert.equal(await page.eval(visible('#shell-loading')), false);
    assert.equal(await page.eval("document.querySelector('#status').textContent"), status ? HOST_TEXTS.en[status] : '');
  }
  assert.deepEqual(page.errors, []);
});

test('host terminal IME stays at the settled cursor during output and follows after quiet', { timeout: 30000 }, async (t) => {
  const { page, loadSettings } = await launch(t);
  await loadSettings('en', 800, 500);
  const link = await page.eval(`(async () => {
    const { Terminal } = await import('/host/src/ui/vendor/xterm.mjs');
    const open = Terminal.prototype.open;
    Terminal.prototype.open = function (parent) {
      window.hostTerminal = this;
      return open.call(this, parent);
    };
    setTerminalStatus(${lit([{ id: 1, here: true, attached: true }])}, false, 'epoch');
    return bridge.find(({ cmd }) => cmd === 'connect').id;
  })()`);
  await page.eval(`terminalConnected(${lit(link)})`);
  for (const type of ['bound', 'attach-ready', 'opened']) {
    await page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit({ t: type, id: 1, ...(type !== 'attach-ready' && { number: 1 }) }))})`);
  }
  await page.until(`document.activeElement.matches(${lit(hostTerminalTyping)})`, 'focused host terminal');
  const positions = await page.eval(`(async () => {
    const term = window.hostTerminal;
    if (document.activeElement !== term.textarea || term.textarea.inert) throw new Error('Host textarea is not focusable');
    const textarea = term.textarea;
    const preedit = term.element.querySelector('.composition-view');
    // Drive the quiet deadline independently of Chrome's scheduling under load.
    const set = window.setTimeout, clear = window.clearTimeout;
    const quiet = new Map();
    window.setTimeout = (run, delay, ...args) => {
      if (delay !== 150) return set(run, delay, ...args);
      const id = Symbol();
      quiet.set(id, () => run(...args));
      return id;
    };
    window.clearTimeout = (id) => typeof id === 'symbol' ? quiet.delete(id) : clear(id);
    const settle = () => {
      if (quiet.size !== 1) throw new Error('Expected one cursor quiet deadline, got ' + quiet.size);
      const [[id, run]] = quiet;
      quiet.delete(id);
      run();
    };
    const position = (el) => [parseFloat(el.style.left), parseFloat(el.style.top)];
    const both = () => [position(textarea), position(preedit)];
    const expected = (col, row) => {
      const screen = term.element.querySelector('.xterm-screen').getBoundingClientRect();
      return [col * screen.width / term.cols, row * screen.height / term.rows];
    };
    const compose = (type, data) => textarea.dispatchEvent(new CompositionEvent(type, { data }));
    const move = async (col, row) => {
      await new Promise((resolve) => {
        const parsed = term.onWriteParsed(() => { parsed.dispose(); resolve(); });
        term.write('\\x1b[' + (row + 1) + ';' + (col + 1) + 'H');
      });
      await new Promise(requestAnimationFrame);
    };
    try {
      await move(6, 2);
      settle();
      const idle = position(textarea);
      await move(1, 9);
      const busy = position(textarea);
      compose('compositionstart');
      compose('compositionupdate', '中文');
      const composing = [both()];
      for (let i = 0; i < 7; i++) {
        await move(10 + i, 12);
        composing.push(both());
      }
      settle();
      const followed = both();
      compose('compositionend', '中文');
      await move(4, 3);
      const endedBusy = position(textarea);
      settle();
      return { idle, busy, composing, followed, endedBusy, endedQuiet: position(textarea),
        expected: [expected(6, 2), expected(16, 12), expected(4, 3)] };
    } finally {
      window.setTimeout = set;
      window.clearTimeout = clear;
    }
  })()`);
  const [start, afterOutput, afterEnd] = positions.expected;
  const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1,
    `${actual} must match ${expected}`));
  near(positions.idle, start);
  near(positions.busy, start);
  for (const pair of positions.composing) for (const position of pair) near(position, start);
  for (const position of positions.followed) near(position, afterOutput);
  near(positions.endedBusy, afterOutput);
  near(positions.endedQuiet, afterEnd);
  assert.deepEqual(page.errors, []);
});

test('host pane errors stay in the pane and support retry and close', { timeout: 30000 }, async (t) => {
  const { page, loadHost } = await launch(t);
  const rows = [{ id: 1, attached: true, here: true, group: homeGroup.id, title: 'Existing shell' }];
  const groups = [homeGroup];
  const latestLink = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'connect').id");
  const connected = (id) => page.eval('terminalConnected(' + id + ')');
  const message = (id, frame) => page.eval('terminalMessage(' + id + ', false, ' + lit(lit(frame)) + ')');
  const ended = (id, why = null) => page.eval(`terminalEnded(${lit(id)}, ${lit(why)})`);
  const lastRequest = (id) => page.eval("JSON.parse(bridge.findLast(m => m.cmd === 'send' && m.id === " + id + ').data)');
  const click = (selector) => page.eval('document.querySelector(' + lit(selector) + ').click()');
  const notice = '.pane .terminal-pane-notice';
  const retry = notice + ' button:first-child';
  const close = notice + ' button:last-child';
  const activeTab = '#tabs .tab[aria-selected="true"]';
  const heading = () => page.eval("document.querySelector('#panes .pane-label .pane-number').textContent");
  const savedTrees = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'save').state.layout.tabs.map(({ tree }) => tree)");
  const text = () => page.eval('document.querySelector(' + lit(notice) + ')?.firstChild.textContent');
  const strip = () => page.eval("[$('status').hidden, $('status').textContent]");
  const lang = HOST_TEXTS.en;

  await loadHost('terminal', 'en', 1180, 720);
  await page.eval("initShell({ minWidth: 640 }); setTerminalStatus(null, true, 'epoch', " + lit(groups) + ')');
  assert.deepEqual(await strip(), [false, lang['terminal.window_locked']]);
  await page.eval('setTerminalStatus(' + lit(rows) + ", false, 'epoch', " + lit(groups) + ')');
  await click('#add');
  let link = await latestLink();
  await ended(link, 'busy');
  assert.equal(await text(), lang['terminal.pipe_busy']);
  await click(retry);
  link = await latestLink();
  await connected(link);
  await message(link, { t: 'error', why: 'open' });
  await ended(link);
  assert.equal(await text(), lang['terminal.open_refused']);
  assert.deepEqual(await strip(), [true, '']);
  assert.equal(await page.eval('document.querySelector(' + lit(retry) + ').textContent'), lang['local.retry']);
  assert.equal(await page.eval('document.querySelector(' + lit(close) + ').textContent'), lang['terminal.close_error_pane']);

  await click(retry);
  const startFailed = await latestLink();
  assert.notEqual(startFailed, link);
  await connected(startFailed);
  await message(startFailed, { t: 'error', why: 'start' });
  await ended(startFailed);
  assert.equal(await text(), lang['terminal.start_failed']);
  assert.equal(await heading(), lang['terminal.window_new']);
  assert.equal(await page.eval(`document.querySelector(${lit(activeTab + ' .tab-title')}).textContent`), lang['terminal.window_new']);
  await click(activeTab);
  assert.deepEqual(await savedTrees(), ['1']);

  await click(retry);
  const retried = await latestLink();
  assert.notEqual(retried, startFailed);
  await connected(retried);
  assert.equal((await lastRequest(retried)).id, null);
  await message(retried, { t: 'bound', id: 2, number: 2 });
  assert.equal(await text(), lang['terminal.start_failed']);
  assert.equal(await heading(), lang['terminal.numbered'].replace('{id}', '2'));
  assert.deepEqual(await savedTrees(), ['1', '2']);
  await message(retried, { t: 'opened', id: 2, number: 2, replay: 0 });
  assert.equal(await page.eval('!!document.querySelector(' + lit(notice) + ')'), false);
  await page.eval('setTerminalStatus(' + lit([...rows, { id: 2, attached: true, here: true, group: homeGroup.id }]) +
    ", false, 'epoch', " + lit(groups) + ')');

  const failClose = async (id) => {
    await click('[data-pane-id="2"] .pane-label [data-pane-action=close_pane]');
    await click('#confirm-action');
    assert.equal((await lastRequest(id)).t, 'terminate');
    await message(id, { t: 'error', why: 'close' });
    assert.equal(await text(), lang['terminal.close_failed']);
    assert.deepEqual(await strip(), [true, '']);
  };
  await failClose(retried);
  await click(retry);
  assert.equal((await lastRequest(retried)).t, 'close');
  link = retried;
  await message(link, { t: 'attach-ready' });
  assert.equal((await lastRequest(link)).id, 2);
  await message(link, { t: 'opened', id: 2, number: 2, replay: 0 });
  assert.equal(await page.eval('!!document.querySelector(' + lit(notice) + ')'), false);
  await failClose(link);
  await click(close);
  assert.deepEqual(await page.eval("[...document.querySelectorAll('#panes .pane')].map(p => p.dataset.paneId)"), ['1']);
  assert.deepEqual(await strip(), [true, '']);
  assert.deepEqual(page.errors, []);
});

test('a host pane waits for its last write before handling a dropped link', { timeout: 30000 }, async (t) => {
  const { page, loadHost, loadShell } = await launch(t);
  const group = { id: 'custom:docs', name: 'Docs', kind: 'custom', color: 'teal' };
  const groups = [group, homeGroup];
  const reply = (id, frame) => page.eval(`terminalMessage(${lit(id)}, false, ${lit(lit(frame))})`);
  const bind = (id) => page.eval(`JSON.parse(bridge.findLast(({ cmd, id }) => cmd === 'send' && id === ${lit(id)}).data)`);
  const link = () => page.eval("bridge.findLast(({ cmd }) => cmd === 'connect').id");
  const connect = (id) => page.eval(`terminalConnected(${lit(id)})`);
  const click = (selector) => page.eval(`document.querySelector(${lit(selector)}).click()`);
  const notice = '#panes .terminal-pane-notice';
  const rows = [{ id: 1, attached: true, here: true, group: homeGroup.id }];
  await loadShell({ width: 1180, height: 720, shell: { minWidth: 640 }, rows, groups });
  const add = '[data-group="' + group.id + '"] button[aria-label="' + HOST_TEXTS.en['terminal.groupNewTerminal'] + '"]';
  await click(add);
  const id = await link();
  await connect(id);
  assert.equal((await bind(id)).id, null);
  assert.equal((await bind(id)).group, group.id);
  await reply(id, { t: 'bound', id: 7, number: 7 });
  await reply(id, { t: 'opened', id: 7, number: 7 });
  await page.eval(`(async () => {
    const { Terminal } = await import('./vendor/xterm.mjs');
    const write = Terminal.prototype.write;
    Terminal.prototype.write = function (bytes, done) {
      Terminal.prototype.write = write;
      window.finishPaneWrite = () => write.call(this, bytes, done);
    };
    terminalMessage(${lit(id)}, true, ${lit(Buffer.from('last output').toString('base64'))});
  })()`);
  await page.eval(`terminalEnded(${lit(id)})`);
  assert.equal(await page.eval(`!!document.querySelector(${lit(notice)})`), false);
  await page.eval('finishPaneWrite()');
  await page.until(`!!document.querySelector(${lit(notice)})`, 'pane failure after the last write');
  assert.equal(await page.eval(`document.querySelector(${lit(notice)}).firstChild.textContent`), HOST_TEXTS.en['terminal.open_failed']);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(notice + ' button')})].map(button => button.textContent)`),
    [HOST_TEXTS.en['local.retry'], HOST_TEXTS.en['terminal.close_error_pane']]);
  await click(notice + ' button:first-child');
  const retried = await link();
  assert.notEqual(retried, id);
  await connect(retried);
  const request = await bind(retried);
  assert.equal(request.id, 7);
  assert.equal(Object.hasOwn(request, 'group'), false);
  await reply(retried, { t: 'bound', id: 7, number: 7 });
  await reply(retried, { t: 'attach-ready' });
  await reply(retried, { t: 'opened', id: 7, number: 7 });
  assert.equal(await page.eval(`!!document.querySelector(${lit(notice)})`), false);
  assert.deepEqual(page.errors, []);
});

test('Mac Shell Command+W closes the focused pane and Shift+Command+W closes the window', { timeout: 30000 }, async (t) => {
  const { page, loadShell, connected, press } = await hostWindow(t);
  const rows = [1, 2].map((id) => ({ id, group: homeGroup.id, here: true, attached: true, program: 'codex' }));
  const tree = { direction: 'right', ratio: .5, first: '1', second: '2' };
  const layout = { selected: '1', waiting: [], tabs: [{ id: '1', focus: '2', tree }] };
  await loadShell({ width: 900, height: 600, rows, groups: [homeGroup],
    shell: { mac: true, saved: { version: 1, epoch: 'epoch', layout, prefs: { confirmTerminalClose: false } } } });
  const links = await page.eval("bridge.filter(({ cmd }) => cmd === 'connect').map(({ id }) => id)");
  const byPane = new Map();
  for (const link of links) {
    await connected(link);
    const id = await page.eval(`JSON.parse(bridge.findLast((m) => m.cmd === 'send' && !m.binary && m.id === ${lit(link)}).data).id`);
    byPane.set(id, link);
    for (const message of [{ t: 'bound', id, number: id }, { t: 'attach-ready', id }, { t: 'opened', id, number: id, replay: 0 }]) {
      await page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(message))})`);
    }
  }
  const terminal = ".pane.focused .xterm-helper-textarea";
  await page.until(visible(terminal), 'focused pane is ready');
  await page.eval(`document.querySelector(${lit(terminal)}).focus()`);
  const chord = async (code, key, windowsVirtualKeyCode, modifiers) => {
    for (const modifier of modifiers) await press(modifier, true);
    for (const down of [true, false]) await press(code, down, { key, windowsVirtualKeyCode });
    for (const modifier of [...modifiers].reverse()) await press(modifier, false);
  };
  await chord('ArrowLeft', 'ArrowLeft', 37, ['MetaLeft']);
  await chord('Enter', 'Enter', 13, ['ShiftLeft']);
  assert.equal(await page.eval(`bridge.filter(m => m.binary && m.id === ${lit(byPane.get(2))}).map(m => atob(m.data)).join('')`), '\x01\x1b\r');
  const terminations = () => page.eval("bridge.filter(m => m.cmd === 'send' && !m.binary && JSON.parse(m.data).t === 'terminate').map(m => m.id)");
  const closed = () => page.eval("bridge.some(m => m.cmd === 'close')");
  await chord('KeyW', 'w', 87, ['MetaLeft']);
  assert.deepEqual(await terminations(), [byPane.get(2)]);
  assert.equal(await closed(), false);
  await page.eval(`terminalMessage(${lit(byPane.get(2))}, false, ${lit(lit({ t: 'closed' }))});
    setTerminalStatus(${lit(rows.slice(0, 1))}, false, 'epoch', ${lit([homeGroup])})`);
  await page.until("document.querySelectorAll('.pane').length === 1", 'only the other pane remains');
  await chord('KeyW', 'W', 87, ['ShiftLeft', 'MetaLeft']);
  assert.equal(await closed(), true);
  assert.deepEqual(await terminations(), [byPane.get(2)]);
  assert.deepEqual(page.errors, []);
});

test('Native Shell pane actions', { timeout: 90000 }, async (t) => {
  const { page, loadHost, loadSettings, evalClick, tabsSettled, mouseClick, press, paneMenuButton, paneMenuPanel, key, button, menu, shown, watchSettingsClose, frames, saved, openLink, connected, choose, mountPanel, setup, rows, status, bindTerminal } = await hostWindow(t);
  const terminalConfirmation = async (height = 500) => {
    await loadSettings('en', 800, height);
    await status();
    return bindTerminal(await openLink(), 1);
  };
  const observeContextMenu = async () => {
    await page.until("document.readyState !== 'loading'", 'page modules');
    return page.eval(`
      window.contextMenus = [];
      window.addEventListener('contextmenu', (event) => contextMenus.push(event.defaultPrevented));
      true;
    `);
  };
  const rightClick = async (target, allowed = false) => {
    const before = await page.eval('contextMenus.length');
    const point = typeof target === 'string' ? await centre(page, target) : target;
    await click(page, point, 'right');
    assert.deepEqual(await page.eval(`contextMenus.slice(${before})`), [!allowed], String(target));
    return point;
  };
  const terminalMenu = '#terminal-context-menu';
  const menuOpen = () => page.eval(`document.querySelector(${lit(terminalMenu)}).matches(':popover-open')`);
  const selectAll = async () => {
    // Specify Chrome's editing command so the same shortcut is exercised on every test OS.
    await page.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['SelectAll'],
    });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyA', key: 'a', modifiers: 2 });
  };
  const selection = () => page.eval('getSelection().toString()');
  const selectionEvents = (selector) => page.eval(`['selectstart', 'dragstart'].map((type) =>
    document.querySelector(${lit(selector)}).dispatchEvent(new Event(type, { bubbles: true, cancelable: true })))`);
  const dragText = async (selector) => {
    const [left, right, y] = await page.eval(`(() => {
      const text = document.querySelector(${lit(selector)});
      text.scrollIntoView({ block: 'nearest' });
      const range = document.createRange();
      range.selectNodeContents(text);
      const rect = range.getClientRects()[0];
      return [rect.left + 1, rect.right - 1, rect.top + rect.height / 2];
    })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left, y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left, y, button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (left + right) / 2, y, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: right, y, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: right, y, button: 'left', clickCount: 1 });
  };
  const assertUiText = async (selector) => {
    await page.until("document.readyState === 'complete'", 'host page modules');
    assert.deepEqual(await selectionEvents(selector), [false, false], selector);
    await dragText(selector);
    assert.equal(await selection(), '', `${selector} drag`);
    await selectAll();
    assert.equal(await selection(), '', `${selector} Ctrl+A`);
  };
  const assertInputSelection = async (selector) => {
    await page.eval(`document.querySelector(${lit(selector)}).focus()`);
    await page.send('Input.insertText', { text: 'editable text' });
    await selectAll();
    const selected = await page.eval(`(() => {
      const input = document.querySelector(${lit(selector)});
      return input.value.slice(input.selectionStart, input.selectionEnd);
    })()`);
    assert.equal(selected, 'editable text');
    assert.deepEqual(await selectionEvents(selector), [true, true], selector);
  };

  await t.test('host terminal controls leave focus in the current typing place', async () => {
    await terminalConfirmation();
    const tab = '#tabs [aria-selected="true"]';
    const tabClose = tab + ' .tab-close';
    const emulator = '.pane.focused .xterm-helper-textarea';
    const active = (selector) => page.eval(`document.activeElement.matches(${lit(selector)})`);
    const ring = (selector) => page.eval(`document.querySelector(${lit(selector)}).matches(':focus-visible')`);
    const dialogOpen = (id) => page.eval(`document.getElementById(${lit(id)}).open`);
    const expanded = (selector) => page.eval(`document.querySelector(${lit(selector)}).getAttribute('aria-expanded') === 'true'`);
    await page.until(`document.activeElement.matches(${lit(emulator)})`, 'focused emulator');

    await mouseClick(tabClose);
    assert.equal(await dialogOpen('confirm'), true);
    await key('Escape');
    assert.equal(await dialogOpen('confirm'), false);
    assert.equal(await active(emulator), true);
    assert.equal(await ring(tabClose), false);

    await mouseClick(paneMenuButton);
    assert.equal(await expanded(paneMenuButton), true);
    await key('Escape');
    assert.equal(await expanded(paneMenuButton), false);
    assert.equal(await active(emulator), true);
    assert.equal(await ring(paneMenuButton), false);

    await mouseClick('#gear');
    assert.equal(await dialogOpen('settings'), true);
    const font = button('font');
    await page.eval('window.focusBeforePicker = document.activeElement');
    await mouseClick(font);
    assert.equal(await expanded(font), true);
    await key('Escape');
    assert.deepEqual(await shown('font'), [false, true]);
    assert.equal(await page.eval('document.activeElement === focusBeforePicker'), true);
    assert.equal(await ring(font), false);
    await mouseClick(font);
    await mouseClick(menu('font') + ' [role=menuitemradio]:nth-child(2)');
    assert.deepEqual(await shown('font'), [false, true]);
    assert.equal(await page.eval('document.activeElement === focusBeforePicker'), true);
    assert.equal(await ring(font), false);
    await key('Escape');
    await page.until("!document.getElementById('settings').open", 'settings dismissed');
    assert.equal(await active(emulator), true);
    assert.equal(await ring('#gear'), false);

    await mouseClick('#gear');
    await click(page, [8, 240]);
    assert.equal(await dialogOpen('settings'), false);
    assert.equal(await active(emulator), true);
    assert.equal(await ring('#gear'), false);

    await key('Tab');
    assert.equal(await active(emulator), true);
    assert.equal(await dialogOpen('confirm'), false);
    await assertTypingFocus(page, hostTerminalTyping);
  });

  await t.test('closing the window leaves its split terminals running and closing the tab ends both', async () => {
    const first = await terminalConfirmation();
    await mouseClick('.pane.focused [data-pane-action=right]');
    const second = await openLink();
    await page.eval(`setTerminalStatus(${lit([...rows, { id: 2, here: true, attached: true }])}, false, 'epoch')`);
    await bindTerminal(second, 2);
    const terminations = () => page.eval(`bridge.filter((m) => m.cmd === 'send' && !m.binary &&
      JSON.parse(m.data).t === 'terminate').map(({ id }) => id)`);

    await evalClick('window-close');
    assert.equal(await page.eval("bridge.at(-1).cmd"), 'close');
    assert.deepEqual(await terminations(), []);
    assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'save').state.layout.tabs[0].tree.second"), '2');

    // The fixture records window-close IPC without tearing down the webview.
    await mouseClick('#tabs [aria-selected=true] .tab-close');
    assert.match(await page.eval("$('detail').textContent"), /end 2 terminals/);
    await evalClick('confirm-action');
    assert.deepEqual(await terminations(), [first, second]);
  });

  await t.test('terminal close confirmation can be disabled for pane and tab buttons and shortcuts', async () => {
    for (const [target, shortcut] of [
      ['.pane-label [data-pane-action=close_pane]'],
      ['.tab-close'],
      [null, 'altKey'],
      [null, 'ctrlKey'],
    ]) {
      await terminalConfirmation();
      await evalClick('gear');
      assert.equal(await page.eval("$('confirm-terminal-close').getAttribute('aria-checked')"), 'true');
      await evalClick('confirm-terminal-close');
      assert.equal(await page.eval("$('confirm-terminal-close').getAttribute('aria-checked')"), 'false');
      assert.equal((await saved()).confirmTerminalClose, false);
      await key('Escape');
      if (target) await mouseClick(target);
      else await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true, code: 'KeyW', shiftKey: true, ${shortcut}: true,
      }))`);
      assert.equal(await page.eval("$('confirm').open"), false);
      assert.equal((await frames()).filter(({ t }) => t === 'terminate').length, 1);
    }
  });

  await t.test('a takeover that wins during tab close can be reopened from the sidebar', async () => {
    const remote = [{ ...rows[0], here: false, name: 'Remote' }];
    const update = () => page.eval(`setTerminalStatus(${lit(remote)}, false, 'epoch', ${lit([homeGroup])})`);
    const tabCount = () => page.eval("$('tabs').children.length");
    for (const statusFirst of [true, false]) {
      const link = await terminalConfirmation();
      await mouseClick('#tabs [aria-selected=true] .tab-close');
      assert.equal(await page.eval("$('confirm').open"), true, 'close asks while the shell is attached');
      await evalClick('confirm-action');
      assert.equal((await frames()).some(({ t }) => t === 'terminate'), true, 'close reaches the driver');
      if (statusFirst) await update();
      await page.eval(`terminalMessage(${link}, false, ${lit(lit({ t: 'detached', reason: 'taken' }))})`);
      if (!statusFirst) await update();
      assert.equal(await tabCount(), 0, 'the dismissed tab stays closed (status first: ' + statusFirst + ')');
      await page.eval("document.querySelector('[data-group-terminal=\"1\"]').click()");
      await update();
      assert.equal(await tabCount(), 1);
    }
  });

  await t.test('the Shell window waits for a choice and confirms a typing refusal once', async () => {
    await loadSettings('en', 800, 500);
    const holder = '.pane.focused .terminal-holder';
    const remote = [{ ...rows[0], here: false, name: 'Phone' }];
    await page.eval(`setTerminalStatus(${lit(remote)}, false, 'epoch', ${lit([homeGroup])})`);
    await page.eval("document.querySelector('[data-group-terminal=\"1\"]').click()");
    const link = await openLink();
    const receive = (message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(message))})`);
    await connected(link);
    await receive({ t: 'bound', id: 1, number: 1 });
    const opens = async () => (await frames()).filter(({ t }) => t === 'open').map(({ take, force }) => [take, force]);
    assert.deepEqual(await opens(), [[true, undefined]]);
    assert.equal(await page.eval("$('confirm').open"), false);
    await receive({ t: 'error', why: 'typing', holder: 'Phone' });
    await page.until("$('confirm').open", 'recent typing requires confirmation');
    assert.equal(await page.eval("$('question').textContent"), 'In use on Phone');
    await evalClick('confirm-action');
    assert.deepEqual(await opens(), [[true, undefined], [true, true]]);
    await receive({ t: 'opened', id: 1, number: 1, replay: 0 });
    await page.eval(`terminalMessage(${lit(link)}, true, btoa('Hello from Shell'))`);
    await page.until(`document.querySelector(${lit(holder)}).hidden && !document.querySelector('.pane.focused .emulator').classList.contains('replaying')`, 'output remains live on the stale list');
    await receive({ t: 'detached', reason: 'taken' });
    await page.until(`!document.querySelector(${lit(holder)}).hidden`, 'the lost pane shows its holder');
    assert.equal(await page.eval(`document.querySelector(${lit(holder + ' button')}).textContent`), 'Continue here');
    await mouseClick('.pane.focused [data-pane-action=close_pane]');
    assert.equal(await page.eval("document.querySelectorAll('.pane').length"), 0);
    assert.equal((await frames()).some(({ t }) => t === 'terminate'), false);
  });

  await t.test('an interrupted tab close reconciles any surviving terminal after reconnecting', async () => {
    await terminalConfirmation();
    await mouseClick('#tabs [aria-selected=true] .tab-close');
    await evalClick('confirm-action');
    assert.equal(await page.eval("$('tabs').children.length"), 0);
    await page.eval("setTerminalStatus(null, false, 'epoch')");
    await status();
    assert.equal(await page.eval("$('tabs').children.length"), 1);
  });

  await t.test('terminal window UI text stays unselected and search text can be selected', async () => {
    await terminalConfirmation();
    for (const selector of ['#brand', '.tab-title', '.pane-label .pane-number']) {
      assert.deepEqual(await selectionEvents(selector), [false, false], selector);
    }
    await mouseClick(paneMenuButton);
    assert.deepEqual(await selectionEvents(paneMenuPanel + ' .menu-item'), [false, false]);
    await key('Escape');
    await evalClick('gear');
    for (const selector of ['#settings-title', '#sample', '#restore']) {
      assert.deepEqual(await selectionEvents(selector), [false, false], selector);
    }
    await assertUiText('#history-label');
    await key('Escape');
    await mouseClick('.pane-label [data-pane-action=close_pane]');
    await assertUiText('#detail');
    await key('Escape');
    await press('ControlLeft', true);
    await press('ShiftLeft', true);
    await key('KeyF');
    await press('ShiftLeft', false);
    await press('ControlLeft', false);
    const searchInput = '.terminal-search input';
    await page.until(`!!document.querySelector(${lit(searchInput)})`, 'host terminal search');
    await assertInputSelection(searchInput);
  });

  await t.test('host context menus are suppressed outside editable text and the emulator', async () => {
    for (const [name, prepare, targets] of [
      ['panel', () => mountPanel({ enrolled: false, online: false }), [['#close', false], ['#user', true], ['#password', true]]],
      ['setup', () => page.eval(`render(${lit(setup)})`), [['#go', false]]],
      ['overlay', () => page.eval("setState({ person: 'Alex', ai: [] })"), [['#bar', false]]],
    ]) {
      await loadHost(name, 'en', 500, 550);
      await prepare();
      await observeContextMenu();
      for (const [selector, allowed] of targets) await rightClick(selector, allowed);
      assert.equal(await page.eval("!!document.querySelector('.menu:not([hidden])')"), false);
    }

    await terminalConfirmation();
    await observeContextMenu();
    for (const selector of ['#brand', '#tabs .tab-title', '.pane-label .pane-number']) {
      await rightClick(selector);
      assert.equal(await menuOpen(), false);
    }
    await evalClick('gear');
    await rightClick('#settings-title');
    assert.equal(await menuOpen(), false);
    await key('Escape');
    await mouseClick('.pane-label [data-pane-action=close_pane]');
    await rightClick('#question');
    assert.equal(await menuOpen(), false);
    await key('Escape');
  });

  await t.test('the terminal context menu uses the clicked pane, current hints and pointer dismissal', async () => {
    const first = await terminalConfirmation(620);
    const say = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(message))})`);
    const write = (link, value) => page.eval(`terminalMessage(${lit(link)}, true, ${lit(Buffer.from(value).toString('base64'))})`);
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true })))}, false, 'epoch')`);
    const bound = async (id) => {
      const link = await openLink();
      await connected(link);
      await say(link, { t: 'bound', id, number: id });
      await status(...Array.from({ length: id }, (_, i) => i + 1));
      await say(link, { t: 'attach-ready', id });
      await say(link, { t: 'opened', id, number: id, replay: 0 });
      return link;
    };
    const menuItem = (index) => terminalMenu + ' > button:nth-of-type(' + index + ')';
    const current = () => page.eval("document.querySelector('.pane.focused .pane-label .pane-number').textContent");
    const physicalFocus = () => page.eval('document.activeElement.matches(".pane.focused .xterm-helper-textarea")');
    const inputFrom = (link) => page.eval(`bridge.filter((m) => m.cmd === 'send' && m.binary && m.id === ${lit(link)}).map((m) => atob(m.data)).join('')`);

    await mouseClick('#gear');
    await page.eval("document.querySelector('#shortcuts [data-shortcut-action=copy]').scrollIntoView({ block: 'nearest' })");
    await mouseClick('#shortcuts [data-shortcut-action=copy]');
    await press('ControlLeft', true);
    await press('AltLeft', true);
    await press('KeyK', true);
    await press('KeyK', false);
    await press('AltLeft', false);
    await press('ControlLeft', false);
    // Settings' close handler dismisses menus. Wait for it before opening the context menu.
    await watchSettingsClose();
    await key('Escape');
    await page.eval('settingsClosed');

    await observeContextMenu();
    const outsideText = await page.eval(`(() => {
      const rect = document.querySelector('.pane .xterm-screen').getBoundingClientRect();
      return [rect.left + 24, rect.top + 24];
    })()`);
    const point = await rightClick(outsideText);
    assert.equal(await menuOpen(), true);
    const [left, top] = await page.eval(`[parseFloat(document.querySelector(${lit(terminalMenu)}).style.left),
      parseFloat(document.querySelector(${lit(terminalMenu)}).style.top)]`);
    assert.ok(Math.abs(left - point[0]) <= 1 && Math.abs(top - point[1]) <= 1);
    assert.deepEqual(await page.eval(`[...document.querySelector(${lit(terminalMenu)}).children].map((el) =>
      el.matches('button') ? [el.firstElementChild.textContent, el.lastElementChild.textContent, el.disabled]
        : el.matches('.menu-sep') ? 'separator' : [el.firstElementChild.textContent, el.firstElementChild.disabled])`),
      [['Copy', 'Ctrl+Alt+K', true], ['Paste', 'Ctrl+Shift+V', false], ['Search', 'Ctrl+Shift+F', false],
        'separator', ['Split right', 'Alt+Shift+D', false], ['Split down', 'Alt+Shift+E', false],
        ['Zoom pane', 'Alt+Shift+Z', true],
        'separator', ['Rename', 'Rename', false], ['Move to another tab', true], ['Move to a new tab', 'Move to a new tab', true],
        'separator', ['Close pane', 'Alt+Shift+W', false]]);
    const separators = await page.eval(`[...document.querySelectorAll(${lit(terminalMenu + ' .menu-sep')})]
      .map((el) => el.getBoundingClientRect().height)`);
    assert.equal(separators.length, 3);
    assert.ok(separators.every((height) => height > 0), 'both menu separators have height');
    await assertTypingFocus(page, hostTerminalTyping);
    assert.equal(await physicalFocus(), true, 'opening the menu keeps focus in the terminal');
    assert.ok(await page.eval(`Number(getComputedStyle(document.querySelector(${lit(menuItem(1))})).opacity) < 1`));
    const at = await centre(page, menuItem(1));
    assert.equal(await page.eval(`document.elementFromPoint(...${lit(at)})?.closest('button')
      === document.querySelector(${lit(menuItem(1))})`), true, 'the press hits disabled Copy');
    await click(page, at);
    assert.equal(await physicalFocus(), true, 'pressing disabled Copy keeps focus in the terminal');
    assert.equal(await page.eval("bridge.some((m) => m.cmd === 'copy')"), false);
    assert.equal(await menuOpen(), true);
    await key('ArrowDown');
    await key('Tab');
    assert.equal(await physicalFocus(), true, 'Tab keeps focus in the terminal');
    const keys = await inputFrom(first);
    assert.ok(keys.includes('\t'), 'Tab reaches the terminal: ' + JSON.stringify(keys));
    assert.equal(await menuOpen(), true);
    assert.equal(await physicalFocus(), true);
    await key('Escape');
    assert.equal(await menuOpen(), false);
    assert.equal(await physicalFocus(), true);
    assert.ok(!(await inputFrom(first)).endsWith('\x1b'), 'Escape stays with the menu');

    await write(first, 'Copy from this pane');
    const rendered = ".pane .xterm-rows > div:first-child";
    await page.until(`document.querySelector(${lit(rendered)})?.textContent.includes('Copy from this pane')`, 'test output is visible');
    const [x, y] = await page.eval(`(() => {
      const rect = document.querySelector(${lit(rendered)}).getBoundingClientRect();
      return [rect.left + 4, rect.top + rect.height / 2];
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 3 });
    }
    // On Linux xterm selects its helper textarea for the primary selection. Read the document range.
    assert.equal(await page.eval(`(() => {
      const selection = getSelection();
      return selection.rangeCount ? selection.getRangeAt(0).toString() : '';
    })()`), '', 'xterm leaves rendered UI text unselected');
    await press('ControlLeft', true);
    await press('AltLeft', true);
    await key('KeyK');
    await press('AltLeft', false);
    await press('ControlLeft', false);
    assert.deepEqual(await page.eval("bridge.filter(({ cmd }) => cmd === 'copy').map(({ text }) => text.trim())"),
      ['Copy from this pane']);
    await rightClick('.pane .xterm-screen');
    assert.equal(await page.eval(`document.querySelector(${lit(menuItem(1))}).disabled`), false);
    await mouseClick(menuItem(1));
    assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'copy').text.trim()"), 'Copy from this pane');
    assert.equal(await physicalFocus(), true);
    await write(first, '\x1b]52;c;' + Buffer.from('Copied by a program 你好').toString('base64') + '\x07');
    await page.until("bridge.findLast((m) => m.cmd === 'copy').text === 'Copied by a program 你好'", 'a program copies with OSC 52');

    await rightClick('.pane .xterm-screen');
    await mouseClick(menuItem(4));
    const second = await bound(2);
    assert.equal(await current(), '#2');
    const firstScreen = '.pane:not(.focused) .xterm-screen';
    await rightClick(firstScreen);
    assert.equal(await current(), '#1');
    await mouseClick(menuItem(2));
    assert.equal(await page.eval("bridge.findLast((m) => m.cmd === 'paste')?.id"), first);
    await mouseClick('.pane:not(.focused) .xterm-screen');
    assert.equal(await current(), '#2');
    await page.eval(`terminalPaste(${first}, 'Pasted into the clicked pane')`);
    assert.ok((await inputFrom(first)).endsWith('Pasted into the clicked pane'));
    assert.equal(await inputFrom(second), '');
    assert.equal(await current(), '#2');

    await mouseClick('.pane:not(.focused) .xterm-screen');
    const firstFocused = '.pane.focused .xterm-screen';
    await rightClick(firstFocused);
    await mouseClick(menuItem(3));
    assert.equal(await page.eval("document.activeElement.matches('#pane-area .terminal-search input')"), true);
    await key('Escape');
    await rightClick(firstFocused);
    await page.clickText(terminalMenu + ' > button > span', 'Close pane', { exact: true });
    const question = () => page.eval("document.getElementById('question').textContent");
    assert.equal(await page.eval("document.getElementById('confirm').open"), true);
    const contextQuestion = await question();
    await key('Enter');
    await mouseClick('.pane.focused .pane-label [data-pane-action=close_pane]');
    assert.equal(await question(), contextQuestion);
    await key('Escape');

    await rightClick(firstFocused);
    await mouseClick(menuItem(5));
    await bound(3);
    assert.equal(await page.eval("document.querySelector('.split.right > .split.down .pane-label .pane-number').textContent"), '#1');

    const tracking = '\x1b[?1000h\x1b[?1006h';
    await write(first, tracking);
    await page.until(`bridge.some((m) => m.cmd === 'send' && !m.binary && m.id === ${lit(first)} &&
      JSON.parse(m.data).t === 'ack' && JSON.parse(m.data).bytes === ${tracking.length})`, 'terminal set pointer tracking');
    await rightClick('.split.down .pane:first-child .xterm-screen');
    assert.equal(await menuOpen(), false);
    assert.match(await inputFrom(first), /\x1b\[<2;/);
    await assertTypingFocus(page, hostTerminalTyping);
  });

  await t.test('pane rename is inline and the host status controls the heading', async () => {
    await loadSettings('en', 800, 500);
    const home = 'C:\\Users\\Owner';
    let row = { id: 1, here: true, attached: true, shell: 'Git Bash', title: 'Program title', cwd: home + '\\repo' };
    const update = async (changes = {}) => {
      row = { ...row, ...changes };
      await page.eval(`setTerminalStatus(${lit([row])}, false, 'epoch')`);
    };
    await page.eval(`initShell({ home: ${lit(home)} })`);
    await update();
    const link = await openLink();
    await connected(link);
    const say = (frame) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(frame))})`);
    await say({ t: 'bound', id: 1, number: 1, shell: 'Git Bash' });
    await say({ t: 'attach-ready', id: 1 });
    await say({ t: 'opened', id: 1, number: 1 });
    await observeContextMenu();

    const title = '.pane-title';
    const input = title + ' input';
    const shownTitle = () => page.eval(`document.querySelector(${lit(title)}).textContent`);
    const value = () => page.eval(`document.querySelector(${lit(input)}).value`);
    const type = (text) => page.eval(`document.querySelector(${lit(input)}).value = ${lit(text)}`);
    const renames = () => page.eval(`bridge.filter((m) => m.cmd === 'send' && m.id === ${lit(link)} && !m.binary)
      .map((m) => JSON.parse(m.data)).filter((m) => m.t === 'rename')`);
    const edit = async (context = false) => {
      if (context) await rightClick('.pane .xterm-screen');
      else await mouseClick('.pane-label [data-pane-action=pane_more]');
      const menu = context ? terminalMenu : '.pane-label [data-pane-action=pane_more] + .menu';
      await page.eval(`[...document.querySelectorAll(${lit(menu + ' > button')})]
        .find((item) => item.textContent === 'Rename').click()`);
      await assertTypingFocus(page, input);
    };

    assert.equal(await shownTitle(), 'Program title');
    await edit();
    assert.equal(await value(), 'Program title');
    await type('Discard this');
    await update({ title: 'Updated title' });
    assert.equal(await value(), 'Discard this');
    await assertTypingFocus(page, input);
    await key('Escape');
    assert.equal(await shownTitle(), 'Updated title');
    assert.deepEqual(await renames(), []);

    await edit(true);
    await type('Build 🚀');
    await key('Enter');
    const rename = (name) => ({ t: 'rename', name });
    assert.deepEqual(await renames(), [rename('Build 🚀')]);
    await update({ custom_name: 'Build 🚀' });
    assert.equal(await shownTitle(), 'Build 🚀');
    assert.equal(await page.eval("document.querySelector('.pane-label .pane-number').textContent"), '#1');

    const paneHeading = await centre(page, '.pane-label .pane-number');
    await click(page, paneHeading, 'left', 2);
    assert.equal(await shownTitle(), '~\\repo');
    assert.equal((await saved()).titleMode, 'cwd');
    await click(page, paneHeading, 'left', 2);
    assert.equal(await shownTitle(), 'Build 🚀');
    assert.equal((await saved()).titleMode, 'program');

    await evalClick('gear');
    await page.eval(`document.querySelector(${lit(button('title-mode'))}).scrollIntoView({ block: 'center' })`);
    await mouseClick(button('title-mode'));
    assert.equal(await choose('title-mode', 'Current folder'), true);
    assert.equal((await saved()).titleMode, 'cwd');
    await page.eval(`document.querySelector('#settings .dialog-close').click()`);
    assert.equal(await shownTitle(), '~\\repo');

    await edit();
    assert.equal(await value(), 'Build 🚀');
    await type('  ');
    await mouseClick('.pane .xterm-screen');
    assert.deepEqual(await renames(), [rename('Build 🚀'), rename('  ')]);
    await update({ custom_name: undefined });
    assert.equal(await shownTitle(), '~\\repo');
    const long = home + '\\' + 'long-folder\\'.repeat(25) + 'final';
    await update({ cwd: long });
    const clipped = await shownTitle();
    assert.match(clipped, /^….{1,}\\final$/);
    assert.equal(await page.eval(`document.querySelector(${lit(title)}).title`), long);
    await page.metrics(640, 500, false);
    await page.until(`document.querySelector(${lit(title)}).textContent.length < ${clipped.length}`, 'directory clips on resize');
    await update({ cwd: undefined });
    assert.equal(await shownTitle(), '');
  });

  await t.test('a terminal wider than the window does not widen the page', async () => {
    await loadSettings('en', 640, 480);
    assert.deepEqual(await page.eval(`(() => {
      const pane = document.createElement(${lit('section')});
      pane.className = ${lit('pane')};
      pane.append(Object.assign(document.createElement(${lit('div')}), { style: ${lit('width: 2000px; height: 10px')} }));
      document.getElementById(${lit('panes')}).append(pane);
      const page = document.documentElement;
      const overflow = [page.scrollWidth - page.clientWidth, pane.getBoundingClientRect().right <= page.clientWidth];
      pane.remove();
      return overflow;
    })()`), [0, true]);
  });

  await t.test('pane menus and heading drags move the live pane and its holder card', async () => {
    await loadHost('terminal', 'en', 800, 500);
    const rows = [
      { id: 1, attached: true, name: 'Phone' },
      { id: 2, attached: true, here: true },
      { id: 3, attached: true, here: true },
    ];
    const layout = { selected: '1', waiting: [], tabs: [
      { id: '1', focus: '1', tree: { direction: 'right', ratio: .5, first: '1', second: '2' } },
      { id: '3', focus: '3', tree: '3' },
    ] };
    await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })} });
      setTerminalStatus(${lit(rows)}, false, 'epoch');
      window.originalPane = document.querySelector('[data-pane-id="1"]');`);
    const pane = (id) => `[data-pane-id="${id}"]`;
    const heading = (id) => pane(id) + ' .pane-label .pane-number';
    const preview = () => page.eval("!document.getElementById('pane-drop-preview').hidden");
    const visible = () => page.eval("[...document.querySelectorAll('[data-pane-id]')].map(el => Number(el.dataset.paneId))");
    const activeTab = () => page.eval("Number(document.querySelector('.tab[aria-selected=true]').dataset.tabId)");
    const saves = () => page.eval("bridge.filter(m => m.cmd === 'save').length");
    // Chromium can clear the held drag state on a move with button 'none', even with buttons: 1.
    const pointer = (type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y,
      button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const begin = async (id) => {
      const start = await centre(page, heading(id));
      await pointer('mousePressed', start);
      return start;
    };
    const waitForTab = (id) => page.until(`document.querySelector('.tab[aria-selected=true]').dataset.tabId === ${lit(String(id))}`, 'hovered tab');
    const taken = pane(1) + ' .terminal-holder';
    assert.equal(await page.eval(`document.querySelector(${lit(taken + ' .text')}).textContent`), 'In use on Phone');
    assert.equal(await page.eval(`document.querySelector(${lit(taken + ' button')}).textContent`), 'Continue here');
    assert.deepEqual(await page.eval(`(() => {
      const card = document.querySelector(${lit(taken)});
      const pane = card.closest('.pane');
      const label = pane.querySelector('.pane-label').getBoundingClientRect();
      const box = pane.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      return {
        fits: rect.width < box.width && rect.top > label.bottom && rect.bottom < box.bottom,
        dimmed: Number(getComputedStyle(pane.querySelector('.emulator')).opacity) < 1,
        close: !pane.querySelector('[data-pane-action=close_pane]').hidden,
        otherFree: document.querySelector('[data-pane-id="2"] .terminal-holder').hidden,
      };
    })()`), { fits: true, dimmed: true, close: true, otherFree: true });

    assert.deepEqual(await page.eval(`(() => {
      const focus = getComputedStyle(originalPane);
      const other = getComputedStyle(document.querySelector('[data-pane-id="2"]'));
      const bottomGlow = getComputedStyle(originalPane, '::after');
      return [focus.boxShadow.includes('0px 0px 5px 0px'), focus.boxShadow.includes('0px 2px 6px -1px'),
        focus.getPropertyValue('--pane-glow').trim() === focus.getPropertyValue('--dark-accent').trim(),
        other.getPropertyValue('--pane-glow').trim(), bottomGlow.bottom, bottomGlow.height,
        bottomGlow.backgroundImage.startsWith('radial-gradient(')];
    })()`), [true, true, true, 'transparent', '0px', '24px', true]);

    const originalCenter = await centre(page, pane(1));
    const beforeOriginalDrop = await saves();
    await begin(1);
    await pointer('mouseMoved', originalCenter);
    assert.equal(await page.eval(`!$('pane-drag-item').hidden && $('group-drop-note').hidden && $('pane-drop-preview').matches('[data-pane-return]:not([hidden])')
      && !document.body.classList.contains('pane-drop-forbidden')`), true);
    await pointer('mouseReleased', originalCenter);
    assert.deepEqual(await visible(), [1, 2]);
    assert.equal(await saves(), beforeOriginalDrop);

    const [x, y] = await begin(1);
    await pointer('mouseMoved', [x + 4, y]);
    assert.equal(await page.eval("document.body.classList.contains('pane-dragging')"), false);
    const centre2 = await centre(page, pane(2));
    await pointer('mouseMoved', centre2);
    assert.equal(await preview(), true);
    assert.equal(await page.eval(`!$('pane-drag-item').hidden && $('pane-drag-item').textContent.includes('#1')`), true);
    await pointer('mouseReleased', centre2);
    assert.deepEqual(await visible(), [2, 1]);

    const tab3 = await centre(page, '[data-tab-id="3"]');
    const beforeHover = await saves();
    await begin(1);
    await pointer('mouseMoved', tab3);
    await waitForTab(3);
    const centre3 = await centre(page, pane(3));
    await pointer('mouseMoved', centre3);
    assert.equal(await page.eval("!$('pane-drop-preview').hidden && !$('group-drop-note').hidden"), true,
      'the centre shows guides and explains the unavailable swap across tabs');
    assert.equal(await page.eval(`(() => {
      const card = $('pane-drag-item').getBoundingClientRect();
      const tip = $('group-drop-note').getBoundingClientRect();
      return tip.bottom <= card.top || tip.top >= card.bottom;
    })()`), true, 'the reason stays clear of the dragged terminal card');
    await key('Escape');
    assert.equal(await page.eval("$('pane-drag-item').hidden"), true);
    await pointer('mouseReleased', centre3);
    assert.equal(await activeTab(), 1);
    assert.equal(await saves(), beforeHover);
    assert.deepEqual(await visible(), [2, 1]);

    await begin(1);
    await pointer('mouseMoved', tab3);
    await waitForTab(3);
    const bottom = await page.eval(`(() => {
      const r = document.querySelector(${lit(pane(3))}).getBoundingClientRect();
      return [r.left + r.width / 2, r.bottom - 16];
    })()`);
    await pointer('mouseMoved', bottom);
    assert.equal(await preview(), true);
    await pointer('mouseReleased', bottom);
    assert.deepEqual(await visible(), [3, 1]);
    assert.equal(await page.eval(`document.querySelector(${lit(pane(1))}) === originalPane
      && originalPane.classList.contains('focused') && !!originalPane.closest('.split.down')
      && !document.querySelector(${lit(taken)}).hidden`), true);

    await begin(1);
    const blank = await centre(page, '#drag');
    await pointer('mouseMoved', blank);
    assert.equal(await page.eval("document.querySelector('#pane-drop-preview.tab-insertion')?.hidden"), false);
    const add = await centre(page, '#add');
    await pointer('mouseMoved', add);
    assert.equal(await page.eval("document.querySelector('#pane-drop-preview.tab-insertion')?.hidden"), false);
    await pointer('mouseReleased', add);
    assert.deepEqual(await visible(), [1]);
    assert.equal(await page.eval("Math.abs($('pane-area').getBoundingClientRect().bottom - originalPane.getBoundingClientRect().bottom - parseFloat(getComputedStyle($('panes')).paddingBottom)) < .02"), true);
    assert.equal(await page.eval("originalPane.querySelector('.pane-label').getBoundingClientRect().bottom < originalPane.querySelector('.terminal-holder').getBoundingClientRect().top"), true);

    await mouseClick(pane(1) + ' .pane-label [data-pane-action=pane_more]');
    const menu = pane(1) + ' .pane-label [data-pane-action=pane_more] + .menu';
    assert.equal(await page.eval(`document.querySelector(${lit(menu + ' > button:last-child')}).disabled`), true);
    await mouseClick(menu + ' button[aria-haspopup="menu"]');
    await mouseClick(menu + ' [role="menu"] > button:nth-child(2)');
    assert.equal(await activeTab(), 3);
    assert.deepEqual(await visible(), [3, 1]);
    assert.equal(await page.eval("document.querySelectorAll('#tabs .tab').length"), 2);
    // Two tabs fit: no fade over the last one, no list of all tabs.
    assert.equal(await page.eval("$('tab-rail').matches('[data-before], [data-after]') || !$('tab-picker').hidden"), false);
    assert.equal(await page.eval("originalPane.classList.contains('focused') && !!originalPane.closest('.split.right')"), true);
  });

  await t.test('pane context menu merge flyout accepts pointer and keyboard input', async () => {
    await loadHost('terminal', 'en', 800, 600);
    const layout = { selected: '1', waiting: [], tabs: ['1', '2'].map((id) => ({ id, focus: id, tree: id })) };
    const rows = [1, 2].map((id) => ({ id, here: true, attached: id === 1 }));
    await page.eval(`initShell({ saved: ${lit({ version: 1, epoch: 'epoch', layout })} });
      setTerminalStatus(${lit(rows)}, false, 'epoch');`);
    const firstLink = await page.eval("bridge.find((m) => m.cmd === 'connect').id");
    await bindTerminal(firstLink, 1);

    const menu = '#terminal-context-menu';
    const trigger = menu + ' button[aria-haspopup="menu"]';
    const flyout = menu + ' [role="menu"]';
    const choice = flyout + ' > button';
    const screen = '[data-pane-id="1"] .xterm-screen';
    const open = async () => {
      await page.until(`!!document.querySelector(${lit(screen)})`, 'pane emulator');
      await click(page, await centre(page, screen), 'right');
      await page.until(`document.querySelector(${lit(menu)}).matches(':popover-open')`, 'pane context menu');
    };
    const expanded = () => page.eval(`[document.querySelector(${lit(trigger)}).getAttribute('aria-expanded'),
      document.querySelector(${lit(flyout)}).hidden]`);
    const move = ([x, y]) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    await open();
    assert.deepEqual(await expanded(), ['false', true]);
    await move(await centre(page, trigger));
    assert.deepEqual(await expanded(), ['true', false]);
    await move(await centre(page, choice));
    assert.deepEqual(await expanded(), ['true', false]);
    await move([0, 0]);
    assert.deepEqual(await expanded(), ['false', true]);
    await page.eval(`document.querySelector(${lit(trigger)}).click()`);
    assert.deepEqual(await expanded(), ['true', false]);
    const hasTypingFocus = () => page.eval("document.activeElement.matches('.pane.focused .xterm-helper-textarea')");
    await key('Tab');
    assert.equal(await hasTypingFocus(), true);
    assert.deepEqual(await expanded(), ['true', false]);
    await key('Escape');
    assert.equal(await page.eval(`document.querySelector(${lit(menu)}).hidden`), true);
    assert.equal(await hasTypingFocus(), true);

    await open();
    await mouseClick(trigger);
    await mouseClick(choice);
    assert.equal(await page.eval("document.querySelector('.tab[aria-selected=true]').dataset.tabId"), '2');
    assert.equal(await page.eval("document.querySelectorAll('#tabs .tab').length"), 1);
    assert.equal(await page.eval(`document.querySelector(${lit(menu)}).hidden`), true);

    await open();
    assert.equal(await page.eval(`document.querySelector(${lit(trigger)}).disabled`), true);
    await move(await centre(page, trigger));
    assert.deepEqual(await expanded(), ['false', true]);
  });

  await t.test('host links open with one click through IPC and use the shared URL rules', async () => {
    const link = await terminalConfirmation();
    await page.eval("window.confirm = () => { window.linkConfirmation = true; return false; };");
    const osc = (url, name) => '\x1b]8;;' + url + '\x07' + name + '\x1b]8;;\x07';
    const write = (text) => page.eval(`terminalMessage(${lit(link)}, true, ${lit(Buffer.from(text).toString('base64'))})`);
    const output = ['https://example.com/plain.', osc('http://example.com/osc', 'OSC-link'),
      osc('file:///private/file', 'File-link')].join('\r\n');
    await write(output);
    await page.until("document.querySelector('.xterm-rows')?.textContent.includes('File-link')", 'link output');
    const point = (row) => page.eval(`(() => {
      const r = document.querySelector('.xterm-rows > div:nth-child(${row})').getBoundingClientRect();
      return [r.left + 10, r.top + r.height / 2];
    })()`);
    const hover = ([x, y], buttons = 0) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons });
    const opened = () => page.eval("bridge.filter(m => m.cmd === 'open-url').map(m => m.url)");
    for (const row of [1, 2, 3]) {
      const at = await point(row);
      await hover(at);
      await click(page, at);
    }
    assert.deepEqual(await opened(), ['https://example.com/plain', 'http://example.com/osc']);
    assert.equal(await page.eval('!!window.linkConfirmation'), false);

    const [x, y] = await point(1);
    await hover([x, y]);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await hover([x + 18, y], 1);
    await hover([x, y], 1);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    assert.deepEqual(await opened(), ['https://example.com/plain', 'http://example.com/osc']);

    await write(mouseReporting + '\r\n' + osc('https://user@example.com/path', 'Rejected link') + '\r\nPlain text');
    await page.until("document.querySelector('.xterm-rows')?.textContent.includes('Plain text')", 'mouse reporting output');
    const reports = () => page.eval("bridge.filter(m => m.cmd === 'send' && m.binary).map(m => atob(m.data)).join('')");
    const expected = ['https://example.com/plain', 'http://example.com/osc'];
    for (const row of [1, 2, 4, 5]) {
      const at = await point(row);
      await hover(at);
      await click(page, at);
    }
    assert.deepEqual(await opened(), [...expected, ...expected]);
    const clicks = await reports();
    assert.match(clicks, /^\x1b\[<0;(\d+);4M\x1b\[<0;\1;4m\x1b\[<0;(\d+);5M\x1b\[<0;\2;5m$/);

    await hover([x, y]);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await hover([x + 18, y], 1);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 18, y, button: 'left', clickCount: 1 });
    assert.match((await reports()).slice(clicks.length), /^\x1b\[<0;\d+;1M\x1b\[<32;(\d+);1M\x1b\[<0;\1;1m$/);

    const beforeRedraw = await reports();
    await hover([x, y]);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await write('\x1b[1;1H\x1b[2KReplaced link');
    await page.until("document.querySelector('.xterm-rows > div')?.textContent.trimEnd() === 'Replaced link'", 'link replaced during the press');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    assert.match((await reports()).slice(beforeRedraw.length), /^\x1b\[<0;(\d+);1M\x1b\[<0;\1;1m$/);
    assert.deepEqual(await opened(), [...expected, ...expected]);
  });

  await t.test('each terminal card splits and closes from its heading, and the tab has one close button', async () => {
    await loadSettings('en', 800, 500);
    const say = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(message))})`);
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true, since: 1, name: 'x' })))}, false, ${lit('epoch')})`);
    await status();
    await evalClick('add');
    const first = await openLink();
    await page.eval(`terminalConnected(${lit(first)})`);
    await say(first, { t: 'bound', id: 1, number: 1, shell: 'Git Bash' });
    await status(1);
    await say(first, { t: 'attach-ready', id: 1 });
    await say(first, { t: 'opened', id: 1, number: 1, replay: 0 });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('#panes .pane-label')})].map((label) =>
      [label.hidden, label.querySelector('.pane-number').textContent, label.querySelector(${lit('.btn.inline')}).hidden])`), [[false, '#1', false]]);
    await tabsSettled();
    const { tab, pane, display, label, labelWidth } = await page.eval(`(() => {
      const tab = document.querySelector('.tab[aria-selected="true"]');
      const label = tab.querySelector('.tab-title');
      const text = document.createRange();
      text.selectNodeContents(label);
      const rect = (el) => el.getBoundingClientRect().toJSON();
      const measure = (row) => ({
        row: rect(row),
        buttons: [...row.querySelectorAll('.btn.icon.inline')].filter((button) => button.getClientRects().length).map((button) => {
          const svg = button.querySelector('svg');
          const shape = svg.firstElementChild;
          return { box: rect(button), icon: rect(svg), stroke: parseFloat(svg.getAttribute('stroke-width')),
            markup: shape.getAttribute('d'), action: button.dataset.paneAction };
        }),
      });
      return {
        tab: measure(tab), pane: measure(document.querySelector('.pane-label')),
        display: rect(label.parentElement), label: rect(label), labelWidth: text.getBoundingClientRect().width,
      };
    })()`);
    const near = (actual, expected, message) =>
      assert.ok(Math.abs(actual - expected) <= 0.5, `${message}: ${actual} vs ${expected}`);
    const centerX = ({ left, width }) => left + width / 2;
    const centerY = ({ top, height }) => top + height / 2;
    for (const [name, { row, buttons }] of Object.entries({ tab, pane })) {
      assert.equal(buttons.length, name === 'tab' ? 1 : 4, name);
      for (const { box, icon, stroke } of buttons) {
        assert.equal(box.width, 18);
        near(box.width, box.height, `${name} square button`);
        near(centerY(box), centerY(row), `${name} button centered in row`);
        near(centerX(icon), centerX(box), `${name} icon centered horizontally`);
        near(centerY(icon), centerY(box), `${name} icon centered vertically`);
        assert.deepEqual([icon.width, icon.height, stroke], [12, 12, 1]);
      }
    }
    assert.deepEqual(pane.buttons.map(({ action }) => action), ['right', 'down', 'pane_more', 'close_pane']);
    assert.equal(pane.buttons.at(-1).markup, tab.buttons[0].markup, 'pane and tab share the close glyph');
    const [{ box: close }] = tab.buttons;
    assert.deepEqual([display.left - tab.row.left, close.left - display.right, tab.row.right - close.right], [12, 4, 9]);
    near(centerY(label), centerY(tab.row) + 1, 'tab label sits one pixel below the row center');
    assert.ok(tab.row.width >= 128 && label.left > display.left);
    assert.ok(label.width >= labelWidth, 'a single terminal title fits beside the close button');

    await mouseClick('.pane.focused [data-pane-action=right]');
    const second = await openLink();
    assert.notEqual(second, first);
    await connected(second);
    await say(second, { t: 'bound', id: 2, number: 2 });
    await status(1, 2);
    await say(second, { t: 'attach-ready', id: 2 });
    await say(second, { t: 'opened', id: 2, number: 2 });
    const focused = () => page.eval(`document.querySelector('.pane.focused .pane-label .pane-number').textContent`);
    assert.equal(await focused(), '#2');
    await page.metrics(520, 480, false);
    const split = '.pane.focused .pane-split-picker';
    await mouseClick(split + ' > button');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(split + ' .menu-item')})].map((item) =>
      [...item.children].map((part) => part.textContent))`), [['Split right', 'Alt+Shift+D'], ['Split down', 'Alt+Shift+E']]);
    await key('Escape');
    // Every language's labels and shortcut hints fit the split menu on one line each.
    for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
      await page.eval(`setLang(${lit({ lang, dict: HOST_TEXTS[lang] })})`);
      await mouseClick(split + ' > button');
      assert.deepEqual(await page.eval(`(() => {
        const items = [...document.querySelectorAll(${lit(split + ' .menu-item')})];
        return [items.map((item) => item.firstElementChild.textContent),
          items.every((item) => item.scrollWidth <= item.clientWidth && [...item.children].every((part) => part.getClientRects().length === 1))];
      })()`), [['terminal.right', 'terminal.down'].map((name) => HOST_TEXTS[lang][name]), true], lang);
      await key('Escape');
    }
    await mouseClick('.pane:not(.focused) .pane-label [data-pane-action=close_pane]');
    assert.equal(await page.eval(`document.getElementById('confirm').open`), true);
    await key('Escape');
    assert.equal(await focused(), '#2');
    await page.eval("document.querySelector('[data-pane-id=\"1\"]').style.flex = '0 0 180px'");
    const more = '[data-pane-id="1"] [data-pane-action="pane_more"]';
    const [moreX, moreY] = await centre(page, more);
    assert.equal(await page.eval(`document.elementFromPoint(${moreX}, ${moreY}).closest('button') === document.querySelector(${lit(more)})`), true);
    await mouseClick(more);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit(more + ' + .menu > button > span:first-child')})]
      .map((item) => item.textContent)`), ['Split right', 'Split down', 'Zoom pane', 'Rename', 'Move to a new tab', 'Close pane']);
    await key('Escape');
  });

  assert.deepEqual(page.errors, []);
});
