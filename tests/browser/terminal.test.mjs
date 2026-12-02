import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, keyboardOf, swipe, touch } from '../browser-input.mjs';
import { centre, lit, q, tap } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';

const enterAlt = '\x1b[?1049h';
const leaveAlt = '\x1b[?1049l';
const mouseReporting = '\x1b[?1002h\x1b[?1006h';
const overlay = '.terminal-selection';
const search = '.terminal-search';
const searchRow = '.terminal-picker .view-row:has(+ .view-row .terminal-stepper)';
const searchButton = `${searchRow} button`;
const onscreenKey = (code) => `.keypad [data-code="${code}"]`;

test('terminal components in headless Chrome', { timeout: 90000 }, async (t) => {
  const { page, load, openPreferences } = await launch(t);
  const write = (text) => page.eval(`fixture.write(${lit(text)})`);
  const cell = (col, row) => page.eval(`fixture.cell(${lit(col)}, ${lit(row)})`);
  const exists = (selector) => `!!document.querySelector(${lit(selector)})`;
  const output = () => page.eval('fixture.sent.join("")');
  const buffer = 'fixture.term.buffer.active';
  const scrollRows = (n) => Array.from({ length: n }, (_, i) => `line ${i}\r\n`).join('');
  const { press } = keyboardOf(page);
  const key = async (code, options) => {
    await press(code, true, options);
    await press(code, false, options);
  };
  const mouseClick = async (selector) => click(page, await centre(page, selector));
  const tapElement = async (selector) => tap(page, await centre(page, selector));
  const hold = async (at, selector) => {
    await touch(page, 'touchStart', [at]);
    try { await page.until(exists(selector), selector); }
    finally { await touch(page, 'touchEnd', []); }
  };
  const run = async (name, body) => t.test(name, async () => { await load(); await body(); });

  await run('one finger moves at least 15 history lines in a 300px swipe', async () => {
    await write(scrollRows(300));
    const before = await page.eval(`${buffer}.viewportY`);
    await swipe(page, await cell(20, 10), [0, 20], 15);
    await page.until(`${buffer}.viewportY <= ${lit(before - 15)}`, '15 lines of history');
    assert.equal(await output(), '');
  });

  for (const [name, screen, mode, expected] of [
    ['alternate screen sends the up arrow on a swipe', enterAlt, '', /\x1b\[A/],
    ['normal screen with mouse reporting sends SGR presses, releases and wheel events', '', mouseReporting, /\x1b\[<64;21;\d+M/],
    ['alternate screen with mouse reporting sends SGR presses, releases and wheel events', enterAlt, mouseReporting, /\x1b\[<64;21;\d+M/],
  ]) {
    await run(name, async () => {
      await write(screen + mode + 'full screen app');
      if (mode) {
        await tap(page, await cell(20, 10));
        assert.equal(await output(), '\x1b[<0;21;11M\x1b[<0;21;11m');
      }
      await swipe(page, await cell(20, 10), [0, 20], 6);
      assert.match(await output(), expected);
    });
  }

  await run('a two-finger pinch increases the terminal font size', async () => {
    const [x, y] = await cell(20, 10);
    const before = await page.eval('fixture.term.options.fontSize');
    await touch(page, 'touchStart', [[x - 30, y], [x + 30, y]]);
    await touch(page, 'touchMove', [[x - 48, y], [x + 48, y]]);
    await touch(page, 'touchEnd', []);
    await page.until(`fixture.term.options.fontSize > ${lit(before)}`, 'larger font');
  });

  await run('holding a plain URL opens its menu and holding an OSC 8 label opens selection', async () => {
    const url = 'https://example.com/path';
    await write(`${url}\r\n\x1b]8;;${url}\x07linked label\x1b]8;;\x07`);
    await hold(await cell(3, 0), '.terminal-url-menu');
    assert.equal(await page.eval("document.querySelector('.terminal-url-destination').textContent"), url);
    assert.equal(await page.eval(exists(overlay)), false);
    await key('Escape');
    await hold(await cell(3, 1), overlay);
    assert.match(await page.eval(`document.querySelector('${overlay} pre').textContent`), /linked label/);
    assert.equal(await page.eval(exists('.terminal-url-menu')), false);
    await tapElement(`${overlay} button`);
    await page.until(`!${exists(overlay)}`, 'tap on Done closes selection');
  });

  await run('selection joins wrapped rows and Done, Esc, a view switch and exit close it', async () => {
    const cols = await page.eval('fixture.term.cols');
    const path = '/a'.repeat(cols) + '/tail';
    await write(`history\r\n${path}\r\n${scrollRows(80)}`);
    await page.eval('fixture.term.scrollToLine(20)');
    await hold(await cell(3, 1), overlay);
    assert.match(await page.eval(`document.querySelector('${overlay} pre').textContent`), /^history\n/);
    assert.ok(await page.eval(`document.querySelector('${overlay} pre').textContent.includes(${lit(path + '\n')})`));
    assert.ok(await page.eval(`document.querySelector('${overlay} pre').scrollTop > 0`));
    assert.ok(await page.eval(`document.activeElement.matches('${overlay} button')`));
    await key('Space');
    await page.until(`!${exists(overlay)}`, 'keyboard activation of Done closes selection');

    await write(enterAlt + mouseReporting + 'only current screen');
    await tap(page, await cell(20, 10));
    assert.equal(await output(), '\x1b[<0;21;11M\x1b[<0;21;11m');
    await page.eval('fixture.sent.length = 0');
    for (const close of [() => key('Escape'), () => page.eval(`fixture.show('files')`), () => page.eval('fixture.exit()')]) {
      await hold(await cell(3, 0), overlay);
      assert.equal(await page.eval(`document.querySelector('${overlay} pre').textContent.trim()`), 'only current screen');
      await close();
      await page.until(`!${exists(overlay)}`, 'selection closed');
      await page.eval(`fixture.show('terminal')`);
    }
    assert.equal(await output(), '');
  });

  await run('on-screen keys stay local and on-screen Esc closes selection or search', async () => {
    await page.eval('fixture.openKeyboard()');
    await write('select this text');
    await hold(await cell(3, 0), overlay);
    for (const tool of [overlay, search]) {
      if (tool === search) {
        await page.eval('fixture.openPanel()');
        await tapElement(searchButton);
      }
      await tapElement(onscreenKey('KeyA'));
      assert.ok(await page.eval(exists(tool)));
      await tapElement(onscreenKey('Escape'));
      await page.until(`!${exists(tool)}`, 'on-screen Esc closes local tool');
      assert.equal(await output(), '');
    }
  });

  await run('search overlays the emulator without resizing it and navigates history above the keyboard', async () => {
    await write('needle old\r\n' + scrollRows(90) + 'needle new');
    await page.eval('fixture.openPanel()');
    const row = `document.querySelector(${lit(searchRow)})`;
    assert.equal(await page.eval(`${row}.firstElementChild.textContent`), 'Search');
    assert.equal(await page.eval(`${row}.previousElementSibling.textContent`), 'New terminal');
    assert.match(await page.eval(`${row}.nextElementSibling.textContent`), /^Text size/);
    const layout = () => page.eval('({ rows: fixture.term.rows, cols: fixture.term.cols, sizes: fixture.sizes.length })');
    const settleLayout = () => page.eval('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
    await settleLayout();
    const before = await layout();
    await tapElement(searchButton);
    await page.until(`document.activeElement.matches('${search} input') && !${exists('.terminal-picker')}`, 'search opened from panel');
    await settleLayout();
    assert.deepEqual(await layout(), before);
    await mouseClick(`${search} button:last-of-type`);
    await page.until(`!${exists(search)} && document.activeElement.matches('.stage, .text-box')`, 'close button restores terminal focus');
    await settleLayout();
    assert.deepEqual(await layout(), before);

    await page.eval('fixture.openPanel()');
    await tapElement(searchButton);
    await page.send('Input.insertText', { text: 'needle' });
    await page.until(`fixture.term.getSelection() === 'needle' && ${exists('.xterm-decoration')}`, 'highlighted search result');
    const match = 'fixture.term.getSelectionPosition().start.y';
    const newer = await page.eval(match);
    await page.eval('fixture.keyboardInset(360)');
    await page.until(`fixture.term.rows < ${lit(before.rows)} && ${match} >= ${buffer}.viewportY && ${match} < ${buffer}.viewportY + fixture.term.rows`, 'match visible above keyboard');
    assert.ok(await page.eval(`document.querySelector('${search}').getBoundingClientRect().bottom < 360`));
    await mouseClick(`${search} button:first-of-type`);
    assert.ok(await page.eval(match) < newer);
    await mouseClick(`${search} button[type=submit]`);
    assert.equal(await page.eval(match), newer);
    await write(enterAlt);
    await page.until(`!${exists(search)}`, 'entering alternate screen closes search');

    await page.eval('fixture.openPanel()');
    const button = `document.querySelector(${lit(searchButton)})`;
    await page.until(`${button}?.disabled`, 'alternate screen disables search');
    await write(leaveAlt);
    await page.until(`${button} && !${button}.disabled`, 'normal screen enables search');
  });

  await t.test('Ctrl+Shift+F and Cmd+F open search and plain Ctrl+F goes to the computer', async () => {
    for (const [shortcut, modifiers, mac] of [
      ['Ctrl+Shift+F', ['ControlLeft', 'ShiftLeft'], false],
      ['Cmd+F', ['MetaLeft'], true],
    ]) {
      const profile = mac && (await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `Object.defineProperties(navigator, {
          userAgentData: { value: { platform: 'macOS' } },
          platform: { value: 'MacIntel' },
          maxTouchPoints: { value: 0 },
        });`,
      })).result.identifier;
      await load();
      if (profile) {
        await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: profile });
        assert.equal(await page.eval("import('/js/env.js').then((env) => env.CONTROLLER_MAC)"), true);
      }
      await press('ControlLeft', true);
      await key('KeyF');
      await press('ControlLeft', false);
      assert.equal(await output(), '\x06');
      for (const modifier of modifiers) await press(modifier, true);
      await key('KeyF', { key: mac ? 'f' : 'F' });
      for (const modifier of [...modifiers].reverse()) await press(modifier, false);
      await page.until(exists(search), `${shortcut} opens search`);
      await key('Escape');
      await page.until(`!${exists(search)} && document.activeElement.matches('.stage, .text-box')`, 'Esc restores terminal focus');
      assert.equal(await output(), '\x06');
    }
  });

  await run('the 20,000-line default applies and Preferences in another tab updates an open terminal', async () => {
    const expected = 20_000;
    assert.equal(await page.eval('fixture.term.options.scrollback'), expected);
    await write(scrollRows(expected + 100));
    assert.equal(await page.eval(`${buffer}.baseY`), expected);
    const prefs = await openPreferences();
    const label = q('terminal.scrollback');
    const row = `[...document.querySelectorAll('.setting-row')].find((row) => row.firstElementChild.firstElementChild.textContent === ${label})`;
    assert.equal(await prefs.eval(`(${row}).querySelector('button').textContent`), '20,000');
    await prefs.eval(`(${row}).querySelector('button').click()`);
    await prefs.eval(`Array.from((${row}).querySelectorAll('[role=menuitemradio]')).find((item) => item.textContent === '5,000').click()`);
    await page.until('fixture.term.options.scrollback === 5000', 'storage event updates scrollback');
    assert.equal(await page.eval(`${buffer}.baseY`), 5000);
    await load();
    assert.equal(await page.eval('fixture.term.options.scrollback'), 5000);
  });

  await run('the shell picker reads on open and reads again only after a successful change', async () => {
    const shells = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'git-bash', name: 'Git Bash' }];
    const message = (frame) => page.eval(`fixture.shellMessage(${lit(frame)})`);
    const read = { t: 'shells' };
    const snapshot = (choices, current = choices[0]) => ({ t: 'shell-settings', shells: choices, current, directory: 'C:\\Work' });
    const toggle = () => page.eval('fixture.toggleShellPanel()');
    const control = () => page.eval('fixture.control');
    const openMenu = async () => {
      const scrolled = await page.eval(`(() => {
        const panels = document.querySelector(${lit('.panels')});
        panels.style.setProperty(${lit('--toolbar-h')}, ${lit('40px')});
        panels.scrollTop = panels.scrollHeight;
        return panels.scrollTop;
      })()`);
      assert.ok(scrolled > 0, 'terminal rows scroll the picker');
      await mouseClick('.terminal-picker [aria-haspopup=menu]');
    };
    const chooseGitBash = () => mouseClick('.terminal-picker [role=menuitemradio]:nth-child(2)');

    await toggle();
    assert.deepEqual(await control(), []);
    await toggle();
    await page.eval(`fixture.shellsCap(${lit(true)})`);
    await toggle();
    await message(snapshot(shells.slice(0, 1)));
    assert.equal(await page.eval(exists('.terminal-picker [aria-haspopup=menu]')), false);
    await toggle();
    await toggle();
    assert.deepEqual(await control(), [read, read]);
    await message({ t: 'terminal-list', rev: 1, more: false, terminals: Array.from({ length: 40 }, (_, i) => ({
      id: i + 1, since: 1, name: 'Phone', attached: true, shell: 'Command Prompt',
    })) });
    await message(snapshot(shells));
    assert.deepEqual(await page.eval(`[...document.querySelector(${lit('.terminal-picker')}).children]
      .slice(-4, -1).map((row) => row.firstElementChild?.firstChild.textContent ?? row.textContent)`),
      ['New terminal', 'New terminals use', 'Search']);
    assert.equal(await page.eval(`document.querySelector(${lit('.terminal-picker .sub')}).textContent`), 'C:\\Work');
    await openMenu();
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('.terminal-picker [role=menuitemradio]')})]
      .map((item) => [item.textContent, item.getAttribute('aria-checked')])`), [['Command Prompt', 'true'], ['Git Bash', 'false']]);
    await chooseGitBash();
    assert.equal(await page.eval(`document.querySelector(${lit('.terminal-picker [aria-haspopup=menu]')}).disabled`), true);
    await message({ t: 'set-shell-result', seq: 1, ok: false });
    assert.equal(await page.eval(`document.querySelector(${lit('.terminal-picker [role=status]')}).textContent`),
      'Could not change the shell for new terminals.');
    await openMenu();
    await chooseGitBash();
    await message({ t: 'set-shell-result', seq: 2, ok: true });
    assert.deepEqual(await control(), [read, read, { t: 'set-shell', seq: 1, id: 'git-bash' },
      { t: 'set-shell', seq: 2, id: 'git-bash' }, read]);
    await message(snapshot(shells, shells[1]));
    await message({ t: 'terminal-list', rev: 2, more: false, terminals: [
      { id: 1, since: 1, name: 'Phone', attached: true, shell: 'Git Bash' },
    ] });
    assert.deepEqual(await page.eval(`[...document.querySelector(${lit('.terminal-picker .tag')}).parentElement.childNodes]
      .map((node) => node.textContent)`), ['Terminal 1', ' ', 'Git Bash', ' · Phone is using it.']);
    await toggle();
    await toggle();
    await message({ t: 'shell-settings', shells: [] });
    assert.equal(await page.eval(exists('.terminal-picker [aria-haspopup=menu]')), false);
  });

  assert.deepEqual(page.errors, []);
});


test('host terminal settings', { timeout: 45000 }, async (t) => {
  const { page, loadSettings } = await launch(t);
  const evalClick = (id) => page.eval(`document.getElementById(${lit(id)}).click()`);
  const controls = () => page.eval(`[...document.querySelectorAll(${lit('#new-shell, #font, #size, #scrollback, #sample, #shortcuts')})]
    .map((control) => control.id)`);
  const frames = () => page.eval(`bridge.filter((m) => m.cmd === ${lit('send')}).map((m) => JSON.parse(m.data))`);
  const openLink = () => page.eval(`bridge.findLast((m) => m.cmd === ${lit('connect')}).id`);
  const shells = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'pwsh', name: 'PowerShell 7' }];
  const snapshot = (current) => ({ t: 'shell-settings', shells, current });
  const reply = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(message))}); terminalEnded(${lit(link)})`);
  const connected = (link) => page.eval(`terminalConnected(${lit(link)})`);
  const choose = (id) => page.eval(`(() => {
    const select = document.getElementById(${lit('new-shell')});
    select.value = ${lit(id)};
    select.dispatchEvent(new Event(${lit('change')}));
  })()`);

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

  await t.test('a pane left alone after a split fills the window again', async () => {
    await loadSettings('en', 800, 500);
    const openPane = async (id, how) => {
      await page.eval(how);
      const link = await openLink();
      await page.eval(`terminalConnected(${lit(link)}); terminalMessage(${lit(link)}, false, ${lit(JSON.stringify({ t: 'bound', id }))})`);
    };
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true, since: 1, name: 'x' })))}, false, ${lit('epoch')})`);
    const widths = () => page.eval(`[...document.querySelectorAll(${lit('#panes .pane')})].map((pane) => Math.round(pane.getBoundingClientRect().width))`);
    await status();
    await openPane(1, `document.getElementById(${lit('add')}).click()`);
    await status(1);
    await openPane(2, `document.dispatchEvent(new KeyboardEvent(${lit('keydown')}, { bubbles: true, code: ${lit('KeyD')}, altKey: true, shiftKey: true }))`);
    await status(1, 2);
    assert.deepEqual(await widths(), [394, 394]);
    await status(1);
    assert.deepEqual(await widths(), [792]);
  });

  await t.test('every pane has its heading and closes from it after a confirmation; the tab splits the focused pane', async () => {
    await loadSettings('en', 800, 500);
    const say = (link, message) => page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify(message))})`);
    const status = (...ids) => page.eval(`setTerminalStatus(${lit(ids.map((id) => ({ id, here: true, attached: true, since: 1, name: 'x' })))}, false, ${lit('epoch')})`);
    await status();
    await evalClick('add');
    const first = await openLink();
    await page.eval(`terminalConnected(${lit(first)})`);
    await say(first, { t: 'bound', id: 1, shell: 'Git Bash' });
    await status(1);
    await say(first, { t: 'attach-ready', id: 1 });
    await say(first, { t: 'opened', id: 1, replay: 0 });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('#panes .pane-label')})].map((label) =>
      [label.hidden, label.querySelector(${lit('b')}).textContent, label.querySelector(${lit('.x')}).hidden])`), [[false, 'Terminal 1 · Git Bash', false]]);

    await page.eval(`document.getElementById(${lit('split')}).click()`);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('#split-menu .menu-item')})].map((item) =>
      [...item.children].map((part) => part.textContent))`), [['Split right', 'Alt+Shift+D'], ['Split down', 'Alt+Shift+E']]);
    // It stays through a status refresh, and Escape closes it without reaching the terminal.
    const menuShown = () => page.eval(`!document.getElementById(${lit('split-menu')}).hidden`);
    await status(1);
    assert.equal(await menuShown(), true);
    const sentBefore = (await frames()).length;
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent(${lit('keydown')}, { key: ${lit('Escape')}, code: ${lit('Escape')}, bubbles: true, cancelable: true }))`);
    assert.deepEqual([await menuShown(), (await frames()).length, await page.eval(`document.activeElement.id`)], [false, sentBefore, 'split']);
    await page.eval(`document.getElementById(${lit('split')}).click()`);
    await page.eval(`document.querySelector(${lit('#split-menu .menu-item')}).click()`);
    assert.notEqual(await openLink(), first);
    assert.equal(await page.eval(`document.getElementById(${lit('split-menu')}).hidden`), true);

    await page.eval(`document.querySelector(${lit('#panes .pane-label .x')}).click()`);
    assert.deepEqual(await page.eval(`[document.getElementById(${lit('confirm')}).open, document.getElementById(${lit('question')}).textContent]`),
      [true, 'Close Terminal 1?']);
    await page.eval(`document.getElementById(${lit('confirm')}).close()`);
  });

  await t.test('a press outside the settings closes them; one inside does not', async () => {
    await loadSettings('en', 640, 480);
    const open = () => page.eval(`document.getElementById(${lit('settings')}).open`);
    await evalClick('gear');
    await click(page, [320, 40]);
    assert.equal(await open(), true);
    await click(page, [8, 240]);
    assert.equal(await open(), false);
  });

  await t.test('one reply per link, closing during a change, and Restore defaults', async () => {
    await loadSettings('en', 640, 480);
    const close = () => page.eval(`new Promise((resolve) => {
      document.getElementById(${lit('settings')}).addEventListener(${lit('close')}, () => resolve(true), { once: true });
      document.getElementById(${lit('settings-close')}).click();
    })`);
    const disconnects = () => page.eval(`bridge.filter((m) => m.cmd === ${lit('disconnect')}).map((m) => m.id)`);

    await evalClick('gear');
    const cancelled = await openLink();
    await connected(cancelled);
    await close();
    assert.deepEqual(await disconnects(), [cancelled]);

    await evalClick('gear');
    const read = await openLink();
    await connected(read);
    await reply(read, snapshot(shells[0]));
    await choose('pwsh');
    const set = await openLink();
    await connected(set);
    await close();
    assert.deepEqual(await disconnects(), [cancelled]);
    await reply(set, { t: 'set-shell-result', seq: set, ok: true });
    assert.equal(await openLink(), set);

    await evalClick('gear');
    const next = await openLink();
    await connected(next);
    await reply(next, snapshot(shells[1]));
    await evalClick('restore');
    assert.equal(await page.eval(`document.getElementById(${lit('new-shell')}).value`), 'pwsh');
    assert.deepEqual(await frames(), [{ t: 'shells' }, { t: 'shells' }, { t: 'set-shell', seq: set, id: 'pwsh' }, { t: 'shells' }]);
  });

  for (const [lang, label] of [
    ['en', 'New terminals use'], ['zh-Hans', '新终端使用'], ['zh-Hant', '新終端機使用'],
  ]) {
    for (const [width, height] of [[640, 480], [800, 500]]) {
      await loadSettings(lang, width, height);
      assert.equal(await page.eval(`document.querySelector(${lit('label[for=new-shell]')}).textContent`), label);
      if (lang === 'en' && width === 640) {
        const directions = ['north', 'east', 'south', 'west', 'north-east', 'north-west', 'south-east', 'south-west'];
        assert.deepEqual(await page.eval(`[...document.querySelectorAll(${lit('#resize-strips > div')})].map((strip) => {
          strip.dispatchEvent(new PointerEvent(${lit('pointerdown')}, { button: 0, isPrimary: true }));
          return [strip.dataset.direction, getComputedStyle(strip).cursor];
        })`), directions.map((dir) => [dir, dir.split('-').map((part) => part[0]).join('') + '-resize']));
        assert.deepEqual(await page.eval(`bridge.filter((m) => m.cmd === ${lit('resize')}).map((m) => m.direction)`), directions);
        const maximize = () => page.eval(`(() => {
          const button = document.getElementById(${lit('maximize')});
          return [...button.querySelectorAll(${lit('svg')})].map((icon) => getComputedStyle(icon).display !== ${lit('none')}).concat(button.getAttribute(${lit('aria-label')}));
        })()`);
        await page.eval('setShellMaximized(false)');
        assert.deepEqual(await maximize(), [true, false, 'Maximize']);
        assert.equal(await page.eval(`setShellMaximized(true); getComputedStyle(document.getElementById(${lit('resize-strips')})).display`), 'none');
        assert.deepEqual(await maximize(), [false, true, 'Restore Down']);
        await page.eval('setShellMaximized(false)');
        assert.deepEqual(await page.eval(`(({ cursor, userSelect }) => [cursor, userSelect])(getComputedStyle(document.getElementById(${lit('brand')})))`), ['default', 'none']);
      }
      await evalClick('gear');
      assert.deepEqual(await controls(), ['new-shell', 'scrollback', 'font', 'size', 'sample', 'shortcuts']);
      assert.equal(await page.eval(`getComputedStyle(document.getElementById(${lit('resize-strips')})).display`), 'none');
      await page.eval(`document.querySelector(${lit('#shortcuts button')}).click();
        document.dispatchEvent(new KeyboardEvent(${lit('keydown')}, { bubbles: true, code: ${lit('KeyE')}, altKey: true, shiftKey: true }))`);
      assert.equal(await page.eval(`document.getElementById(${lit('shortcut-warning')}).hidden`), false);
      const bounds = await page.eval(`(() => {
        const dialog = document.getElementById(${lit('settings')});
        const rect = dialog.getBoundingClientRect();
        const columns = dialog.querySelector(${lit('.settings-columns')}).getBoundingClientRect();
        const actions = dialog.querySelector(${lit('.dialog-actions')}).getBoundingClientRect();
        return [rect.x, rect.y, rect.width, rect.height, dialog.scrollWidth - dialog.clientWidth,
          dialog.scrollHeight - dialog.clientHeight, columns.bottom <= actions.top];
      })()`);
      assert.deepEqual(bounds, [(width - 600) / 2, (height - 440) / 2, 600, 440, 0, 0, true], lang);
    }
  }
  assert.deepEqual(page.errors, []);
});
