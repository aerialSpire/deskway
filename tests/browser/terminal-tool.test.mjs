import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keyboardOf } from '../browser-input.mjs';
import { LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';

const captureDirectory = process.env.DESKWAY_TERMINAL_SHOTS;
async function capture(page, name) {
  if (!captureDirectory) return;
  await mkdir(captureDirectory, { recursive: true });
  const { result } = await page.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(captureDirectory, name + '.png'), Buffer.from(result.data, 'base64'));
}

const click = (page, selector) => page.eval('document.querySelector(' + lit(selector) + ').click()');
const visible = (selector) => '!!document.querySelector(' + lit(selector) + ')';

async function emulateTitleBar(page, { overlay, mac = false }) {
  // CDP has no override for display-mode or the titlebar-area environment variables.
  const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'const originalMedia = window.matchMedia.bind(window); window.matchMedia = (query) => ' +
      'query === "(display-mode: window-controls-overlay)" ? Object.assign(new EventTarget(), { matches: ' +
      lit(overlay) + ' }) : originalMedia(query);' + (mac ? 'Object.defineProperties(navigator, {' +
        'userAgentData: { value: undefined }, platform: { value: "MacIntel" }, maxTouchPoints: { value: 0 } });' : ''),
  });
  return () => page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
}

async function insets(page, { x = 0, right, height }) {
  await page.eval('const root = document.documentElement; ' +
    'root.style.setProperty("--overlay-x", ' + lit(x + 'px') + '); ' +
    'root.style.setProperty("--overlay-height", ' + lit(height + 'px') + '); ' +
    'root.style.setProperty("--overlay-width", "calc(100vw - " + ' + lit((x + right) + 'px') + ' + ")");');
}

test('host and controller Shell components have the same effective styles in both themes', { timeout: 120000 }, async (t) => {
  const { page, loadShell, loadTerminalTool } = await launch(t);
  const width = 1280, height = 800;
  const rows = [
    { id: 1, title: 'Build', shell: 'PowerShell', cwd: '/projects/deskway', group: 'deskway', since: 40,
      attached: true, here: true, closable: true, name: '', status: { plugin: 'claude-code', state: 'working' }, program: 'claude-code' },
    { id: 2, title: 'Run tests', shell: 'PowerShell', group: 'deskway', since: 20,
      attached: false, closable: true, name: '', status: { plugin: 'codex', state: 'waiting' }, program: 'codex' },
    { id: 3, title: 'Check logs', shell: 'bash', group: 'ws:home', since: 10, attached: false, closable: true, name: '' },
  ];
  const groups = [{ id: 'deskway', name: 'Deskway', kind: 'custom', color: 'blue' }, { id: 'ws:home', name: 'Home', kind: 'workspace' }];
  const shells = [{ id: 'default', name: 'PowerShell' }];
  const sharedRoots = ['.pane', '#group-sidebar', '.hbar', '#settings', '.menu:not([hidden])'];
  const properties = ['fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'color', 'backgroundColor',
    'borderTopWidth', 'borderTopColor', 'borderTopStyle', 'borderTopLeftRadius', 'boxShadow', 'opacity',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'height', 'gap', 'display', 'alignItems', 'translate'];
  const collect = `(() => {
    const signature = (el) => {
      if (el.matches('.shell-brand')) return '.shell-brand';
      const id = el.id.replace(/^shell-choice-\\d+-label/, 'shell-label').replace(/^group-sidebar-group-.+/, 'group-sidebar-group');
      return el.localName + (id && !/\\d/.test(id) ? '#' + id : '') +
        [...el.classList].filter((cls) => !/^(entering|arriving)$/.test(cls)).sort().map((cls) => '.' + cls).join('') +
        (el.dataset.paneAction ? '[' + el.dataset.paneAction + ']' : '');
    };
    const result = {};
    const visit = (el, key) => {
      if (!el.getClientRects().length || el.matches('.xterm')) return;
      const style = getComputedStyle(el);
      result[key] = Object.fromEntries(${lit(properties)}.map((prop) => [prop, style[prop]]));
      const seen = new Map();
      const children = [...el.children].flatMap((child) => child.matches('.shell-choices') ? [...child.children] : [child]);
      for (const child of children) {
        const label = signature(child);
        const count = (seen.get(label) ?? 0) + 1;
        seen.set(label, count);
        visit(child, key + '/' + label + ':' + count);
      }
    };
    for (const root of ${lit(sharedRoots)}) {
      [...document.querySelectorAll(root)].forEach((el, index) => visit(el, root + ':' + index));
    }
    return result;
  })()`;
  const surface = (selector) => page.until(visible(selector), selector);
  const settle = () => page.eval('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  async function sample(host) {
    await surface('.pane .xterm');
    await page.until('document.querySelectorAll("#group-sidebar [data-group-terminal]").length === 3', 'same sidebar rows');
    assert.equal(await page.eval('Array.from(document.querySelectorAll("#group-sidebar [data-group-terminal]")).every(row => row.closest("section[data-group]"))'), true);
    await page.eval('document.fonts.ready.then(() => true)');
    await settle();
    const plain = await page.eval(collect);
    await click(page, '.group-sidebar-heading-actions .dropdown > button');
    await surface('.menu:not([hidden]) .menu-item');
    await settle();
    const menu = await page.eval(collect);
    await page.eval('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    await click(page, '#gear');
    if (host) await page.eval(`for (const { id } of bridge.filter(({ cmd, request }) => cmd === 'control' && request.t === 'shells')) {
      terminalControlReply(id, ${lit(JSON.stringify({ t: 'shell-settings', shells, current: shells[0] }))});
    }`);
    await surface('#settings[open]');
    await page.until('document.querySelector(' + lit('[id$="-label-value"][id^="shell"]') +
      ')?.textContent === "PowerShell"', 'same shell choice');
    await settle();
    return { workspace: plain, menu, settings: await page.eval(collect) };
  }

  // The frame has different insets, and capsule tabs use a different track and tab label.
  // The pane shell tag is dimmer when a computer tag precedes it.
  const allowed = [
    { element: /\/\.shell-brand:\d+\b/, props: ['fontSize', 'lineHeight', 'letterSpacing'], reason: 'native caption text size' },
    { element: /^\.hbar.*(?:\.shell-brand|\.tab|#add|#gear)/, props: ['alignItems', 'backgroundColor', 'borderTopColor', 'borderTopLeftRadius',
      'borderTopStyle', 'borderTopWidth', 'boxShadow', 'color', 'display', 'gap', 'height', 'marginBottom', 'marginLeft',
      'marginTop', 'paddingLeft', 'paddingRight', 'translate'], reason: 'joined and capsule tab frames' },
    { element: /^\.hbar:0$/, props: ['height', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight'], reason: 'window insets' },
    { element: /^\.pane:0(?:\/div\.pane-body:\d+(?:\/div\.emulator:\d+)?)?$/, props: ['height'], reason: 'pane area follows the frame height' },
    { element: /^#group-sidebar:0(?:\/div[.#]group-sidebar-(?:viewport|scroll|list|divider):\d+)*$/, props: ['height'], reason: 'sidebar follows the frame height' },
    { element: /\.pane-shell\b/, props: ['backgroundColor', 'marginLeft'], reason: 'computer and shell tags share the heading' },
  ];
  const differences = [];
  for (const theme of ['light', 'dark']) {
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] });
    await loadShell({ width, height, rows, groups,
      shell: { appearance: theme, saved: { version: 1, epoch: 'epoch', prefs: { groupsExpanded: true } } } });
    const links = await page.eval('bridge.filter(({ cmd }) => cmd === "connect").map(({ id }) => id)');
    for (const link of links) {
      await page.eval(`terminalConnected(${lit(link)})`);
      const terminal = await page.eval(`JSON.parse(bridge.findLast((m) =>
        m.cmd === 'send' && m.id === ${lit(link)} && !m.binary).data).id`);
      for (const type of ['bound', 'attach-ready', 'opened']) {
        await page.eval(`terminalMessage(${lit(link)}, false, ${lit(JSON.stringify({ t: type, id: terminal }))})`);
      }
    }
    const host = await sample(true);
    for (const overlay of [true, false]) {
      const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: 'window.shellParity = ' + lit({ rows, groups }),
      });
      const clear = await emulateTitleBar(page, { overlay });
      try { await loadTerminalTool(); }
      finally {
        await clear();
        await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      }
      if (overlay) await insets(page, { right: 232, height: 32 });
      await page.eval('controllerShell.theme(' + lit(theme) + ')');
      const controller = await sample(false);
      for (const state of Object.keys(host)) {
        const shared = Object.keys(host[state]).filter((element) => element in controller[state]);
        for (const required of ['.pane-label', '.pane-shell', '.terminal-shell-tag', '.group-sidebar-row', '.group-sidebar-header',
          '.group-sidebar-footer', '.terminal-group-count', ...(state === 'menu' ? ['.menu-item']
            : state === 'settings' ? ['#settings-title', '#theme-label', '#shell-label', '#history-label', '#sample'] : [])]) {
          assert.ok(shared.some((name) => name.includes(required)), `missing ${required} in ${state}`);
        }
        for (const element of shared) for (const prop of properties) {
          const a = host[state][element][prop], b = controller[state][element][prop];
          if (a === b || prop === 'height' && Math.abs(parseFloat(a) - parseFloat(b)) < 1 ||
              allowed.some((entry) => entry.element.test(element) && entry.props.includes(prop))) continue;
          differences.push(`${element} ${prop}: ${a} | ${b} (${theme} ${overlay ? 'window' : 'tab'})`);
        }
      }
    }
  }
  assert.deepEqual([...new Set(differences)], []);
});

test('terminal tool scopes its sidebar, preserves disconnected panes, opens Files, and releases on close', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const clickText = (selector, text) => page.clickText(selector, text.trim());
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(visible('.pane .xterm'), 'first free terminal');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 1);
  assert.equal(await page.eval('document.querySelector(".tab-title > small").textContent'), 'deskway');
  assert.equal(await page.eval('document.querySelector(".pane-computer").textContent'), 'Workstation');
  const disclosure = '#group-sidebar .group-sidebar-toggle[aria-label=Deskway]';
  assert.equal(await page.eval(visible(disclosure + '[aria-expanded=true]')), true);
  await click(page, disclosure);
  await loadTerminalTool();
  await page.until(visible(disclosure + '[aria-expanded=false]'), 'sidebar group stays folded after reload');
  await click(page, disclosure);
  await capture(page, 'first-terminal');

  await click(page, '.shell-computer-picker');
  await page.until('document.activeElement.matches(".shell-picker-menu input")', 'picker filter focus');
  await page.send('Input.insertText', { text: 'Check logs' });
  await capture(page, 'picker');
  const kb = keyboardOf(page);
  for (const [key, windowsVirtualKeyCode] of [['ArrowDown', 40], ['ArrowDown', 40], ['Enter', 13]]) {
    await kb.press(key, true, { key, windowsVirtualKeyCode });
    await kb.press(key, false, { key, windowsVirtualKeyCode });
  }
  await page.until('document.querySelectorAll(".tab").length === 2', 'second computer terminal');
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".tab")].map((tab) => JSON.parse(tab.dataset.tabId).filter((_, i) => i !== 1))'),
    [['first', 1], ['second', 1]]);
  await page.until(visible('.pane .xterm'), 'second emulator');
  await click(page, '.shell-computer-picker');
  assert.equal(await clickText('.shell-picker-computer', 'build-box'), true);
  assert.equal(await page.eval('document.querySelectorAll("#group-sidebar [data-group-terminal]").length'), 1);
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 2);

  const paneId = await page.eval('document.querySelector(".pane").dataset.paneId');
  await page.eval('controllerShell.online("second", false)');
  await page.until(visible('.pane[data-away] .shell-away:not([hidden])'), 'lost workspace');
  assert.equal(await page.eval('document.querySelector(".pane .emulator").inert'), true);
  assert.equal(await page.eval('document.querySelector(".pane .emulator .xterm") !== null'), true);
  await capture(page, 'away');
  await page.eval('controllerShell.online("second", true)');
  await page.until('document.querySelector(".pane").dataset.paneId === ' + lit(paneId) +
    ' && !document.querySelector(".pane").hasAttribute("data-away")', 'returned workspace');

  await page.eval('controllerShell.lock("second")');
  await page.until(visible('.workspace-access:not([hidden]) input'), 'locked workspace');
  await capture(page, 'locked');
  await page.eval('const field = document.querySelector(".workspace-access input"); field.value = "fixture"; field.form.requestSubmit()');
  await page.until('!document.querySelector(".workspace-access:not([hidden])")', 'unlocked workspace');
  assert.equal(await page.eval('controllerShell.events.filter(([, m]) => m.t === "workspace-unlock").map(([pc]) => pc).join()'), 'second');

  await click(page, '.pane [data-pane-action="pane_more"]');
  await capture(page, 'pane-menu');
  assert.equal(await clickText('.menu:not([hidden]) .menu-item', 'View files'), true);
  await page.until('document.querySelector(".shell-files .files-list")?.textContent.includes("README.md") && ' +
    'controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "list" && m.path?.at(-1) === btoa("deskway"))',
    'files in the working directory');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "resolve-terminal-path").map(([pc, m]) => [pc, m.id, m.text])'),
    [['second', 1, '.']]);
  await capture(page, 'files');
  await click(page, '.shell-files > .pane-label > button');

  await click(page, '.tab[aria-selected="true"] .tab-close');
  await page.until('document.querySelectorAll(".tab").length === 1', 'tab released');
  assert.equal(await page.eval('controllerShell.events.some(([, m]) => m.t === "end-terminal" || m.t === "terminate")'), false);
  assert.equal(await page.eval('controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "close")'), true);
  await click(page, '#group-sidebar .group-sidebar-row .terminal-actions button');
  assert.equal(await clickText('.menu:not([hidden]) .menu-item', 'End terminal'), true);
  await capture(page, 'end-confirmation');
  assert.equal(await page.eval(visible('#confirm[open] #confirm-action.danger')), true);
  await click(page, '#confirm-action');
  await page.until('!document.querySelector("#group-sidebar [data-group-terminal]")', 'terminal ended');
  assert.equal(await page.eval('controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "end-terminal" && m.id === 1)'), true);
  await click(page, '.pane [data-pane-action="right"]');
  await page.until('document.querySelectorAll("#panes .xterm").length === 2', 'split on the focused pane computer');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "open" && m.new).map(([pc]) => pc)'), ['first']);
  await capture(page, 'split');
  await click(page, '#gear');
  await page.until('document.querySelectorAll("[id^=shell-choice-][id$=-value]").length === 2 && ' +
    'document.querySelector("[id^=shell-choice-][id$=-value]").textContent === "PowerShell"', 'per-computer shell settings');
  await capture(page, 'settings');
  await loadTerminalTool('en', { allHeld: true });
  await page.until(visible('.shell-empty:not([hidden], :disabled)'), 'empty workspace with a New terminal button');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 0);
  await capture(page, 'empty');
  await click(page, '.shell-empty');
  await page.until(visible('.pane .xterm'), 'new terminal from an empty workspace');
  assert.deepEqual(page.errors, []);
});

test('terminal title bars and picker fit both themes in every language', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const lang of LANGS) for (const dark of [false, true]) for (const width of [1280, 900]) for (const overlay of [false, true]) {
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
    await page.until(visible('.pane .xterm'), 'terminal ready');
    assert.equal(await page.eval('document.querySelector(".terminal-tool").dataset.tabStyle'), overlay ? 'window' : 'capsule', mode);
    assert.equal(await page.eval('document.documentElement.scrollWidth'), width, mode);
    if (overlay) {
      assert.ok(await page.eval('document.querySelector("#gear").getBoundingClientRect().right <= ' + lit(width - 232)));
      assert.equal(await page.eval('document.querySelector(".hbar").offsetHeight'), 40);
    }
    await capture(page, [mode, lang, dark ? 'dark' : 'light', width].join('-'));
    await click(page, '.shell-computer-picker');
    assert.equal(await page.eval('document.querySelector(".shell-picker-menu input").getAttribute("placeholder")'), WEB_TEXTS[lang]['terminal.filterComputers']);
    assert.equal(await page.eval('document.documentElement.scrollWidth'), width);
    assert.deepEqual(page.errors, []);
  }
});

test('macOS overlay aligns the terminal controls with the titlebar area', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  for (const dark of [false, true]) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    const clear = await emulateTitleBar(page, { overlay: true, mac: true });
    await loadTerminalTool();
    await clear();
    await insets(page, { x: 82, right: 78, height: 38 });
    await page.until(visible('.pane .xterm'), 'terminal ready');
    assert.deepEqual(await page.eval('[".shell-computer-picker", "#gear"].map(s => {' +
      ' const r = document.querySelector(s).getBoundingClientRect(); return (r.top + r.bottom) / 2; })'), [19, 19]);
    assert.equal(await page.eval('getComputedStyle(document.querySelector(".shell-caption-line")).display'), 'none');
    assert.equal(await page.eval('getComputedStyle(document.querySelector(".shell-brand")).display'), 'none');
    await capture(page, 'mac-overlay-' + (dark ? 'dark' : 'light'));
  }
});

test('the computers page opens one terminal window and shows the icon alone in portrait', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.metrics(1280, 800);
  await page.eval('fixture.showDevices([]); window.opened = []; const win = { closed: false, focus: () => opened.push("focus") }; ' +
    'window.open = (url) => { opened.push(new URL(url).search); return win; }');
  await capture(page, 'computers-landscape');
  await click(page, '.terminal-tool-entry');
  await click(page, '.terminal-tool-entry');
  assert.deepEqual(await page.eval('opened'), ['?terminals', 'focus']);
  await page.metrics(390, 844, true);
  assert.equal(await page.eval('getComputedStyle(document.querySelector(".terminal-tool-entry > span")).display'), 'none');
  assert.equal(await page.eval('document.documentElement.scrollWidth'), 390);
  await capture(page, 'computers-portrait');
});

test('portrait terminal pages keep the same attachment through Back layers and rotation', { timeout: 90000 }, async (t) => {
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
  await capture(page, 'portrait-home-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-home-dark');
  await page.eval('controllerShell.theme("light")');

  await click(page, '.terminal-portrait-controls button[aria-label="Activity"]');
  await page.until(visible(view('activity')), 'activity');
  await page.until('document.querySelector(".terminal-portrait-scroll").textContent.includes("Confirm the test database")', 'latest activity notice');
  assert.equal(await page.eval(groupedRows), true);
  await capture(page, 'portrait-activity-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-activity-dark');
  await page.eval('controllerShell.theme("light")');
  await click(page, '.terminal-portrait-controls button[aria-label="Activity"]');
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
  await click(page, '.terminal-tool > .toolbar-tab');
  await page.until(visible('.terminal-portrait-title.shown'), 'title bar returns');
  assert.equal(await page.eval(sizes), before, 'title visibility does not resize the terminal');

  await click(page, '.terminal-portrait-identity');
  await page.until(visible(view('overview') + ' .terminal-portrait-picture pre'), 'overview renders the open buffer');
  assert.match(await page.eval('document.querySelector(".terminal-portrait-picture pre").textContent'), /\$ Build/);
  assert.equal(await page.eval('document.querySelectorAll(".terminal-portrait-picture > span").length'), 1);
  await click(page, '.terminal-portrait-overview-footer button.picker');
  assert.equal(await page.clickText('.terminal-portrait-overview-footer .menu-item', 'build-box'), true);
  await page.until('Array.from(document.querySelectorAll(".terminal-portrait-page-dot")).map(dot => dot.getAttribute("aria-label")).join() === "Home"',
    'the second computer’s overview shows its folder group');
  await click(page, '.terminal-portrait-overview-footer button.picker');
  assert.equal(await page.clickText('.terminal-portrait-overview-footer .menu-item', 'Workstation'), true);
  await capture(page, 'portrait-overview-light');
  await page.eval('controllerShell.theme("dark")');
  await capture(page, 'portrait-overview-dark');
  await page.eval('controllerShell.theme("light")');
  await page.eval('history.back()');
  await page.until(visible(view('terminal')), 'back from overview');
  await click(page, '.keypad .kb-expand');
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

  await click(page, '.terminal-tool > .toolbar-tab');
  await click(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.until(visible('.terminal-portrait-title .menu:not([hidden])'), 'terminal menu');
  await capture(page, 'portrait-terminal-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-title .menu:not([hidden])")', 'Back hides menu');
  await click(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'View files');
  await page.until(visible('.shell-files:not([hidden]) .files-surface'), 'full-screen files');
  await capture(page, 'portrait-files');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".shell-files:not([hidden])")', 'Back hides files');
  await click(page, '.terminal-tool > .toolbar-tab');
  await click(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'Search', { exact: true });
  assert.equal(await page.eval('document.activeElement.matches(".pane .terminal-search input")'), true);
  assert.equal(await page.eval('document.querySelector(".terminal-portrait-title").classList.contains("shown")'), false);
  await click(page, '.terminal-search button[aria-label=Close]');

  const admissions = await page.eval('controllerShell.admissions');
  const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").length';
  const opened = await page.eval(opens);
  await page.metrics(844, 390, true, 1);
  await page.until(visible('.terminal-tool:not([data-portrait-view]) .pane.focused .xterm'), 'landscape workspace');
  await page.metrics(390, 844, true, 1);
  await page.until(visible(view('terminal') + ' .pane.focused .xterm'), 'portrait again');
  assert.equal(await page.eval('controllerShell.admissions'), admissions);
  assert.equal(await page.eval(opens), opened);
  await page.eval('history.back()');
  await page.until(visible(view('home')), 'Back puts the terminal back');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "close")'), true);

  await page.metrics(844, 390, true, 1);
  await page.until(visible('.terminal-tool:not([data-portrait-view])'), 'landscape workspace');
  await click(page, '.shell-computer-picker');
  assert.equal(await page.clickText('.shell-picker-menu .menu-item', 'Build'), true);
  await page.until(visible('.pane.focused .emulator:not(.unrendered) .xterm'), 'terminal opened in landscape');
  const reopened = await page.eval(opens);
  await page.metrics(390, 844, true, 1);
  await page.until(visible(view('terminal') + ' .pane.focused .xterm'), 'open landscape terminal remains visible in portrait');
  assert.equal(await page.eval(opens), reopened);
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
    await click(page, '.terminal-portrait-identity');
    assert.equal(await page.eval(visible(tile + ' pre')), true, 'putting it back keeps the picture');
    await back();
    await page.until(visible('[data-portrait-view="terminal"]'), 'back from overview');
    await back();
    await page.until(visible(home), 'Run tests is put back');
    await page.eval(change);
    await page.eval(restore);
    await page.until('document.querySelector(".terminal-portrait-scroll").textContent.includes("Run tests")', 'list returned');
    await open('Run tests');
    await click(page, '.terminal-portrait-identity');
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
  await click(page, '.pane-taken button');
  await click(page, '#confirm-action');
  await page.until('controllerShell.events.some(([, event]) => event.t === "open" && event.take && event.holder_rev === 7)', 'take sends the holder revision');
  await page.until(visible('.pane.focused .xterm'), 'taken terminal opens');
  await click(page, '.terminal-tool > .toolbar-tab');
  await click(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  assert.equal(await page.eval(visible('#confirm[open] #confirm-action.danger')), true);
  await click(page, '#confirm-cancel');
  assert.equal(await page.eval('controllerShell.events.some(([, event]) => event.t === "end-terminal")'), false);
  await click(page, '.terminal-portrait-title [aria-haspopup="menu"]');
  await page.clickText('.terminal-portrait-title .menu-item', 'End terminal');
  await page.clickText('#confirm-action', 'End terminal');
  await page.until('controllerShell.events.some(([, event]) => event.t === "end-terminal" && event.id === 1)', 'end reaches the host');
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
  await click(page, disclosure);
  assert.equal(await find('Build'), false);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible(disclosure + '[aria-expanded=false]'), 'group stays folded after reload');
  assert.equal(await find('Build'), false);
  await click(page, disclosure);

  await click(page, '.terminal-portrait-controls button[aria-label=Search]');
  await page.send('Input.insertText', { text: 'check logs' });
  assert.equal(await find('Check logs'), true);
  assert.equal(await find('Build'), false);
  await click(page, '.terminal-portrait-controls button[aria-label=Search]');
  await click(page, '.terminal-portrait-controls button[aria-label=Filter]');
  await page.clickText('.terminal-portrait-menu .menu-item', 'State', { exact: true });
  await page.clickText('.terminal-portrait-menu .menu-item', 'Waiting', { exact: true });
  assert.equal(await find('Run tests'), true);
  assert.equal(await find('Build'), true); // A notice marks a working terminal as waiting.
  await click(page, '.terminal-portrait-controls button[aria-label=Filter]');
  await page.clickText('.terminal-portrait-menu .menu-item', 'State', { exact: true });
  await page.clickText('.terminal-portrait-menu .menu-item', 'All states', { exact: true });

  await page.eval(`(() => {
    const row = document.querySelector(${lit(rows)});
    const center = row.getBoundingClientRect();
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 3,
      clientX: center.left + center.width / 2, clientY: center.top + center.height / 2 }));
  })()`);
  await page.until(visible('.terminal-portrait-row .menu:not([hidden])'), 'held press opens row menu');
  await page.eval('document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3 }))');
  await capture(page, 'portrait-row-menu');
  await page.eval('history.back()');
  await page.until('!document.querySelector(".terminal-portrait-row .menu:not([hidden])")', 'row menu closes');

  await page.eval('controllerShell.lock("first")');
  await page.until(visible('.terminal-portrait-computer[data-state=locked] input[type=password]'), 'locked computer');
  await capture(page, 'portrait-computer-states');
  await page.clickText(rows, 'Check logs');
  await page.until(visible('.pane.focused .xterm'), 'open on the second computer');
  await page.eval('controllerShell.online("second", false); controllerShell.theme("dark");');
  await page.until(visible('.pane.focused[data-away] .shell-away:not([hidden])'), 'lost connection keeps the last screen');
  await capture(page, 'portrait-reconnecting-dark');
});

test('landscape exposes the shared keyboard only for touch input', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(844, 390, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.until(visible('.pane.focused .xterm'), 'focused landscape terminal');
  const button = '.terminal-tool-keyboard';
  const displayed = 'document.querySelector(' + lit(button) + ').getClientRects().length > 0';
  assert.equal(await page.eval(displayed), false);
  await page.eval('document.dispatchEvent(new PointerEvent("pointermove", { pointerType: "touch" }))');
  await page.until(displayed, 'touch keyboard control');
  await click(page, button);
  await page.until(visible('.keypad:not(.collapsed)'), 'shared landscape keyboard');
  await page.eval('document.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse" }))');
  await page.until('!(' + displayed + ') && !document.querySelector(".keypad")', 'mouse layout returns');
});


test('restored tabs attach only when shown and reopen only after they were shown', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en', { example: 'restored' });
  const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").map(([, event]) => event.id)';
  await page.until(`${opens}.length === 1`, 'selected restored tab attaches');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 10);
  assert.deepEqual(await page.eval(opens), [1]);
  await click(page, '.tab:nth-child(2)');
  await page.until(`${opens}.length === 2`, 'second tab attaches when shown');
  assert.deepEqual(await page.eval(opens), [1, 2]);
  await page.eval('controllerShell.online("first", false)');
  await page.until(visible('.pane[data-away]'), 'computer goes away');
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
  await page.until(visible('.pane .emulator:not(.unrendered) .xterm'), 'initial replay drawn');
  await page.eval('controllerShell.scrollToTop()');
  await page.until(visible(earlier), 'bounded replay offers earlier output');
  const visibleLine = 'controllerShell.topLine';
  const line = await page.eval(visibleLine);
  assert.ok(line);
  await click(page, earlier);
  await page.until(visible('.pane .emulator:not(.unrendered) .xterm'), 'full replay drawn');
  assert.equal(await page.eval(visibleLine), line);
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, event]) => event.t === "open").map(([, event]) => event.replay_limit ?? null)'), [81920, null]);
});

test('terminal tool offers Retry and Choose another terminal in each orientation', { timeout: 45000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const portrait of [false, true]) await t.test(portrait ? 'portrait' : 'landscape', async () => {
    await page.metrics(portrait ? 390 : 1280, 800, portrait);
    await loadTerminalTool('en', { portrait, example: 'timeout' });
    if (portrait) {
      await page.until(visible('.terminal-portrait-row'), 'terminal list');
      await page.clickText('.terminal-portrait-row .list-row', 'Build');
    }
    const opens = 'controllerShell.events.filter(([, event]) => event.t === "open").length';
    const opening = '.pane .terminal-opening:not([hidden])';
    await page.until(`${opens} === 1`, 'first open sent');
    assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    await page.until(`${opens} === 2`, 'automatic retry sent');
    assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    await page.until(`document.querySelector(${lit(opening)})?.querySelectorAll("button").length === 2`, 'failure choices');
    assert.equal(await page.clickText(opening + ' button', 'Retry', { exact: true }), true);
    await page.until(`${opens} === 3`, 'manual retry sent');
    assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    await page.until(`${opens} === 4`, 'manual retry gets one automatic retry');
    assert.equal(await page.eval('controllerShell.expireOpening()'), true);
    assert.equal(await page.clickText(opening + ' button', 'Choose another terminal', { exact: true }), true);
    const chooser = portrait ? '[data-portrait-view="home"]' : '.shell-picker-menu:not([hidden])';
    await page.until(visible(chooser), 'terminal chooser');
  });
});
