import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { centre, click, clickSteady, controlsOf, pressSelector, drag, heldPress, hover, keyboardOf, tap, waitFor } from '../browser-input.mjs';
export { clickSteady, controlsOf, pressSelector } from '../browser-input.mjs';
import { LANGS, lit, Page, spawnHeadlessChrome, words } from '../e2e/harness.mjs';
import { serveFixtures } from './fixtures.mjs';

const chrome = process.env.CHROME || {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] || 'google-chrome';

// Node runs each test file in its own process. Contexts isolate its tests without restarting Chrome.
let fixtureServer;
const browsers = new Map();
after(async () => {
  const stopped = await Promise.allSettled([...browsers.values()].map(async (starting) => {
    const browser = await starting.catch(() => null);
    await browser?.close();
  }));
  const fixtures = await fixtureServer?.catch(() => null);
  await fixtures?.close();
  for (const result of stopped) if (result.status === 'rejected') throw result.reason;
});

// WebGL in headless Chrome needs SwiftShader, which slows every page: only WebGL tests ask for it.
async function startBrowser(webgl) {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'deskway-browser-'));
  const local = ['--remote-debugging-address=127.0.0.1', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    '--proxy-server=http://127.0.0.1:1', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];
  const browser = spawnHeadlessChrome(chrome, profile, 0, webgl ? [...local, '--enable-unsafe-swiftshader'] : local);
  let launchError, root;
  browser.on('error', (error) => { launchError = error; });
  const exited = new Promise((resolve) => browser.once('close', resolve));
  const close = async () => {
    if (root?.ws.readyState === WebSocket.OPEN && browser.exitCode === null) {
      await root.send('Browser.close').catch(() => browser.kill());
    } else browser.kill();
    await exited;
    root?.ws.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 6 });
  };
  let port;
  try {
    const [devtoolsPort, path] = await waitFor(async () => {
      if (launchError) throw launchError;
      if (browser.exitCode !== null) throw new Error(`Chrome exited with ${browser.exitCode}`);
      const contents = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      const endpoint = contents.trim().split(/\r?\n/);
      return endpoint.length === 2 && endpoint;
    }, 'Chrome DevTools');
    port = devtoolsPort;
    root = await Page.open({ webSocketDebuggerUrl: `ws://127.0.0.1:${port}${path}` });
  } catch (error) {
    await close();
    throw error;
  }
  return {
    root, close,
    async newPage(browserContextId, url) {
      const { result: { targetId } } = await root.send('Target.createTarget', { url, browserContextId });
      const target = await waitFor(async () => {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        return targets.find((entry) => entry.id === targetId);
      }, 'Chrome page target');
      return Page.open(target);
    },
  };
}

export async function emulateTitleBar(page, { overlay, mac = false }) {
  // CDP has no override for display-mode or the titlebar-area environment variables.
  const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'const originalMedia = window.matchMedia.bind(window); ' +
      'window.testOverlay = Object.assign(new EventTarget(), { matches: ' + lit(overlay) + ' }); ' +
      'window.matchMedia = (query) => query === "(display-mode: window-controls-overlay)" ? testOverlay : originalMedia(query); ' +
      'Object.defineProperties(navigator, {' +
      'userAgentData: { value: undefined }, platform: { value: ' + lit(mac ? 'MacIntel' : 'Win32') +
      ' }, maxTouchPoints: { value: 0 } });',
  });
  return () => page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
}

export async function insets(page, { x = 0, right, height }) {
  await page.eval('{ const root = document.documentElement; ' +
    'root.style.setProperty("--overlay-x", ' + lit(x + 'px') + '); ' +
    'root.style.setProperty("--overlay-height", ' + lit(height + 'px') + '); ' +
    'root.style.setProperty("--overlay-width", "calc(100vw - " + ' + lit((x + right) + 'px') + ' + ")"); }');
}

export async function paintedContrast(page, selectors) {
  const { result } = await page.send('Page.captureScreenshot', { format: 'png' });
  return page.eval(`(async () => {
    const image = new Image();
    image.src = 'data:image/png;base64,${result.data}';
    await image.decode();
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return ${JSON.stringify(selectors)}.map(selector => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      if (x < 0 || y < 0 || x + width > image.width || y + height > image.height) return -1;
      // Compare the painted text and its background inside the component, excluding borders.
      const pad = selector.endsWith('.signal') ? 0 : 4;
      const pixels = ctx.getImageData(x + pad, y + pad, width - 2 * pad, height - 2 * pad).data;
      let low = 255, high = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const value = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      return high - low;
    });
  })()`);
}

export async function launch(t, { webgl = false } = {}) {
  fixtureServer ??= serveFixtures();
  if (!browsers.has(webgl)) browsers.set(webgl, startBrowser(webgl));
  const [fixtures, { root, newPage }] = await Promise.all([fixtureServer, browsers.get(webgl)]);
  const { url } = fixtures;
  const { result: { browserContextId } } = await root.send('Target.createBrowserContext', { disposeOnDetach: true });
  const pages = [];
  t.after(async () => {
    for (const page of pages) page.ws.close();
    const { error } = await root.send('Target.disposeBrowserContext', { browserContextId });
    if (error) throw new Error(error.message);
  });
  const page = await newPage(browserContextId, 'about:blank');
  pages.push(page);
  await page.metrics(390, 844, true);
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  // Mode matrices share a browser context. Seed only the requested document, leaving reloads alone.
  async function navigateController(url, portrait, { home = false } = {}) {
    const seed = [];
    if (portrait !== undefined) seed.push("localStorage.setItem('deskway.layout', '" + (portrait ? 'portrait' : 'landscape') + "')");
    if (home) seed.push("localStorage.setItem('deskway.startView.fixture', 'list')");
    if (!seed.length) return page.send('Page.navigate', { url });
    const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: seed.join(';') });
    try { return await page.send('Page.navigate', { url }); }
    finally { await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
  }
  let loadNumber = 0;
  const loadHost = async (name, lang, w, h, scale = 1) => {
    // A Preferences tab opened by an earlier test leaves this one in the background, where Chrome
    // throttles timers and may skip rendering.
    await page.send('Page.bringToFront');
    // Host windows are desktop windows used with a mouse: no touch emulation, so hover applies.
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.metrics(w, h, false, scale);
    const visit = fixtures.hostUrl(name === 'transfer' ? 'overlay' : name, lang);
    if (name === 'transfer') visit.searchParams.set('transfer', '1');
    visit.searchParams.set('run', ++loadNumber);
    await page.send('Page.navigate', { url: visit.href });
    const ready = { overlay: 'overlay-ready', transfer: 'transfer-ready' }[name] || 'ready';
    await page.until(`location.href === ${lit(visit.href)} && bridge.some((m) => m.cmd === ${lit(ready)})`, `host ${name} fixture`);
    if (name === 'terminal') await page.eval(`(() => {
      const publish = setTerminalStatus;
      const home = { id: 'ws:home', name: 'Home', kind: 'workspace' };
      window.setTerminalStatus = (list, locked, epoch, groups = []) => {
        const folders = new Set(groups?.filter(({ kind }) => kind === 'workspace').map(({ id }) => id));
        const folder = folders.values().next().value ?? home.id;
        folders.add(home.id);
        const rows = list?.map(({ id, number = id, group = home.id, workspace_group = group, ...row }) =>
          ({ ...row, id, number, group, workspace_group: folders.has(workspace_group) ? workspace_group : folder }));
        const definitions = rows?.some((row) => row.group === home.id || row.workspace_group === home.id) && !groups?.some(({ id }) => id === home.id)
          ? [...(groups ?? []), home] : groups;
        publish(rows, locked, epoch, definitions);
      };
    })()`);
  };
  return {
    page, loadHost,
    async loadControllerWindows({ portrait } = {}) {
      await page.send('Page.bringToFront');
      const visit = new URL('controller-windows.html', url).href;
      const { result } = await navigateController(visit, portrait, { home: true });
      assert.equal(result.errorText, undefined, result.errorText);
      await page.until(`location.href === ${lit(visit)} && !!document.querySelector('[data-page=list]')`, 'My computers', 30000);
    },
    async loadComponents({ lang, theme, width, height, touch, gallery }) {
      const visit = new URL('components.html', url);
      if (gallery) visit.searchParams.set('gallery', gallery);
      visit.searchParams.set('lang', lang);
      visit.searchParams.set('run', ++loadNumber);
      await page.send('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-color-scheme', value: theme },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ] });
      await page.metrics(width, height, touch);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
      await page.send('Page.navigate', { url: visit.href });
      await page.until('location.href === ' + lit(visit.href) + ' && !!window.components', 'component fixture');
    },
    async loadTerminalTool(lang = 'en', { allHeld = false, portrait, touch = portrait ?? false, example, computer } = {}) {
      const visit = new URL('controller-shell.html', url);
      visit.searchParams.set('lang', lang);
      if (allHeld) visit.searchParams.set('held', '1');
      if (portrait) visit.searchParams.set('portrait', '1');
      if (computer) visit.searchParams.set('computer', computer);
      if (example) visit.searchParams.set('example', example);
      visit.searchParams.set('run', ++loadNumber);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
      await navigateController(visit.href, portrait);
      await page.until('location.href === ' + lit(visit.href) + ' && !!window.controllerShell', 'controller terminal fixture');
    },
    // The Shell window, started with `initShell(shell)`, showing `rows` in `groups` when given.
    async loadShell({ lang = 'en', width, height, scale, shell = {}, rows, groups, epoch = 'epoch' }) {
      await loadHost('terminal', lang, width, height, scale);
      await page.eval(`initShell(${lit(shell)});
        ${rows ? `setTerminalStatus(${lit(rows)}, false, ${lit(epoch)}${groups ? `, ${lit(groups)}` : ''});` : ''}`);
    },
    async loadSettings(lang, w, h, scale) {
      await loadHost('terminal', lang, w, h, scale);
      await page.eval(`initShell({ fonts: ${lit(['Consolas', 'Cascadia Mono'])} })`);
    },
    async load({ attach = false, lang = 'en', os = 'windows', touch = true, portrait } = {}) {
      // A real press arms the live desktop's beforeunload question. Retire the
      // previous fixture before navigating to the next case.
      if (loadNumber) await page.eval("import('/js/frames/app/state.js').then(m => m.liveDesktop()?.hide())");
      // A new Preferences tab can leave this one hidden and xterm waiting to render.
      await page.send('Page.bringToFront');
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
      const visit = new URL(url);
      visit.searchParams.set('run', ++loadNumber);
      if (lang !== 'en') visit.searchParams.set('lang', lang);
      if (attach) visit.searchParams.set('attach', '1');
      if (os !== 'windows') visit.searchParams.set('os', os);
      await navigateController(visit.href, portrait);
      await page.until(`location.href === ${lit(visit.href)} && !!window.fixture?.${attach ? 'term' : 'revealed'}`, 'terminal fixture');
    },
    async reopenWorkspace() {
      const next = await newPage(browserContextId, 'about:blank');
      pages.push(next);
      await page.send('Page.close');
      await next.metrics(1280, 850, false, 1);
      await next.send('Page.navigate', { url: new URL('controller-windows.html', url).href });
      await next.until("!!document.querySelector('.terminal-tool[data-tool=terminal]')", 'terminal after closing workspace');
      return next;
    },
    // A second tab of the same browser, on the Account page.
    async openOtherTab() {
      const tab = await newPage(browserContextId, url);
      pages.push(tab);
      await tab.until('!!window.fixture?.term', 'second tab fixture');
      await tab.eval('fixture.showAccount()');
      return tab;
    },
  };
}

// Let fonts, resize observers and finite transitions finish before measuring.
export const settle = page => page.eval(`(async () => {
  await document.fonts.ready;
  const frame = () => new Promise(requestAnimationFrame);
  await frame();
  await Promise.allSettled(document.getAnimations().filter(a =>
    a.playState === 'running' && Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished));
  await frame();
  await frame();
})()`);

export async function assertTypingFocus(page, expected) {
  const state = await page.eval(`(() => {
    const active = document.activeElement;
    const matches = active.matches(${lit(expected)});
    return {
      active: matches ? null : [active.localName, active.id, active.className],
      controls: [...document.querySelectorAll(':focus, :focus-visible')]
        .filter((el) => !matches || el !== active).map((el) => el.outerHTML),
      outlined: active.matches('body, dialog, [role="dialog"], [role="alertdialog"]') && getComputedStyle(active).outlineStyle !== 'none',
    };
  })()`);
  assert.deepEqual(state, { active: null, controls: [], outlined: false }, `expected focus on ${expected}`);
}

export const stageTyping = '.stage, .stage > .text-box';

export const enterAlt = '\x1b[?1049h';

export const mouseReporting = '\x1b[?1002h\x1b[?1006h';

export const overlay = '.terminal-selection';

export const search = '.terminal-search';



export const chineseGlyph = "[...document.querySelectorAll('.xterm-rows span')].find((span) => span.textContent === '中')";

export const chineseOutput = Buffer.from('中').toString('base64');

export const homeGroup = { id: 'ws:home', name: 'Home', kind: 'workspace' };

export const COMPACT_RAIL = 37;

export const systemMono = [
  'ui-monospace', 'SFMono-Regular', 'SF Mono', 'Menlo', 'Monaco', 'Cascadia Mono', 'Consolas', 'Courier New',
  'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono', 'Roboto Mono', 'Droid Sans Mono',
];

export async function chineseGlyphFont(page, expectedFamilies) {
  await page.until(`!!(${chineseGlyph})`, 'rendered Chinese character');
  const stack = await page.eval(`getComputedStyle(${chineseGlyph}).fontFamily`);
  const families = stack.split(',').map((family) => family.trim().replaceAll('"', ''));
  assert.deepEqual(families, [...expectedFamilies, 'monospace']);
  return stack;
}

export async function screenshotPixel(page, clip) {
  const { result: { data } } = await page.send('Page.captureScreenshot', { format: 'png', clip });
  return page.eval(`(async () => {
    const sample = new Image();
    sample.src = ${lit('data:image/png;base64,' + data)};
    await sample.decode();
    const canvas = new OffscreenCanvas(1, 1).getContext('2d');
    canvas.drawImage(sample, 0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    return 'rgb(' + [r, g, b].join(', ') + ')';
  })()`);
}

export const dropShots = process.env.DESKWAY_POLISH_DROP_SHOTS;

export async function saveDropShot(page, name, width, height, measurements) {
  if (!dropShots) return;
  await page.eval('document.fonts.ready.then(() => new Promise(requestAnimationFrame))');
  const { result } = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const image = Buffer.from(result.data, 'base64');
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [width * 2, height * 2]);
  await writeFile(join(dropShots, name + '.png'), image);
  console.log('Drop shot', JSON.stringify({ name, width, height, measurements }));
}

export const captureDirectory = process.env.DESKWAY_TERMINAL_SHOTS;

export async function capture(page, name) {
  if (!captureDirectory) return;
  await mkdir(captureDirectory, { recursive: true });
  const { result } = await page.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(captureDirectory, name + '.png'), Buffer.from(result.data, 'base64'));
}

export const activate = (page, selector) => page.eval('document.querySelector(' + lit(selector) + ').click()');
// An item of the account menu at the app bar's end, which holds everything the bar offers (Scan to open, the layout).
export async function fromAccountMenu(page, label) {
  await activate(page, '.app-bar-account');
  return page.clickText('.app-bar-account + .menu:popover-open .menu-item', label, { exact: true });
}

// Named layouts, saved and opened from the account menu.
export const namedLayouts = (page) => ({
  async save(name) {
    await fromAccountMenu(page, words('layouts.title'));
    await page.until(present('#dialog-root .dialog-actions .primary'), 'layouts');
    await activate(page, '#dialog-root .dialog-actions .primary');
    await page.until(visible('#dialog-root input'), 'a name');
    await page.eval(`(() => { const input = document.querySelector('#dialog-root input'); input.value = ${lit(name)}; input.form.requestSubmit(); })()`);
    await page.until(`!document.querySelector('#dialog-root .dialog')`, 'saved');
  },
  async use(name) {
    await fromAccountMenu(page, words('layouts.title'));
    await page.until(present(`#dialog-root [data-layout-name=${lit(name)}] .entry-open`), name);
    await activate(page, `#dialog-root [data-layout-name=${lit(name)}] .entry-open`);
    await settle(page);
  },
});

// The workspace's sidebar: a computer's row, or All computers.
export const sidebarComputer = (id) => `#group-sidebar .side-row[data-computer=${id}]`;
// Load the lazy workspace graph before pressing. Import failures surface here instead
// of being caught by the UI and turning into a timeout waiting for a connection.
export async function enterDetailTool(page) {
  const target = await page.eval("import('/js/frames/workspace/page.js').then(() => fixture.detailTarget)");
  await controlsOf(page)(target);
  await page.until("document.querySelector('.terminal-tool:not([hidden])')", 'workspace entry');
}

// Replace the device list as a signaling update would, including the live links.
export const markHere = (page, id) => page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices, renderFromServer }) => {
  setDevices(state.devices.map(device => ({ ...device, here: device.id === ${lit(id)} })));
  renderFromServer();
})`);

// Press the centre of the entire row, including when it folds to a chip.
export async function openAllComputers(page, phone, label) {
  // The compact class changes before the flex-basis animation even starts.
  // Its first two frames can have the same centre while the rail is still wide.
  await page.until("!document.querySelector('[data-sidebar-motion]')", 'sidebar width released');
  const root = phone ? '.workspace-heading' : '#group-sidebar';
  await controlsOf(page, phone)(root + ' .computer-filter[aria-label=' + lit(label) + ']');
  await page.until(present('.menu:popover-open [role=menuitemcheckbox]'), 'computer choices');
}

export const pressSidebar = (page, name) => page.clickText('#group-sidebar .side-press', name, { exact: true });

export const present = selector => '!!document.querySelector(' + lit(selector) + ')';
export const visible = selector => '!!document.querySelector(' + lit(selector) + ')?.getClientRects().length';
export const atCentre = (page, input = click) => async selector => input(page, await centre(page, selector));

export async function sessionTerminal(t) {
  const { page, load, openOtherTab } = await launch(t);
  const write = (text) => page.eval(`fixture.write(${lit(text)})`);
  const cell = (col, row) => page.eval(`fixture.cell(${lit(col)}, ${lit(row)})`);
  const output = () => page.eval('fixture.sent.join("")');
  const buffer = 'fixture.term.buffer.active';
  const scrollRows = (n) => Array.from({ length: n }, (_, i) => `line ${i}\r\n`).join('');
  const { press, key } = keyboardOf(page);
  const searchKey = async () => {
    await press('ControlLeft', true);
    await press('ShiftLeft', true);
    await key('KeyF', { key: 'F' });
    await press('ShiftLeft', false);
    await press('ControlLeft', false);
  };
  const mouseClick = atCentre(page);
  const tapElement = atCentre(page, tap);
  const hold = (at, selector) => heldPress(true, () => page.until(present(selector), selector))(page, at);
  const run = async (name, body) => t.test(name, async () => { await load(); await body(); });
  return { page, load, openOtherTab, write, cell, output, buffer, scrollRows, press, key, searchKey, mouseClick, tapElement, hold, run };
}

export async function hostWindow(t) {
  const { page, loadHost, loadSettings, loadShell } = await launch(t);
  const evalClick = (id) => page.eval(`document.getElementById(${lit(id)}).click()`);
  const tabsSettled = () => page.until(`!document.querySelector('.hbar').getAnimations({ subtree: true })
    .some((animation) => animation instanceof CSSTransition || animation.animationName === 'tab-in')`, 'tabs and title buttons at rest');
  const controls = () => page.eval(`[...document.querySelectorAll(${lit('#settings-fields .setting-row > .tip-text:first-child, #sample, #shortcuts')})]
    .map((control) => control.id)`);
  const mouseClick = atCentre(page);
  const { press, key } = keyboardOf(page);
  const paneMenuButton = '.pane.focused .pane-label [data-pane-action=pane_more]';
  const paneMenuPanel = '.pane.focused .pane-label [data-pane-action=pane_more] + .menu';
  const picker = (name) => `#${name}-label + .dropdown`;
  const button = (name) => `${picker(name)} > button`;
  const menu = (name) => `${picker(name)} .menu`;
  const shown = (name) => page.eval(`[!document.querySelector(${lit(menu(name))}).hidden, document.getElementById('settings').open]`);
  const watchSettingsClose = () => page.eval(`window.settingsClosed = new Promise((resolve) =>
    document.getElementById('settings').addEventListener('close', () => resolve(true), { once: true }));
    true;`);
  const shownValue = (name) => page.eval(`document.querySelector(${lit(button(name) + ' span')}).textContent`);
  const frames = () => page.eval(`bridge.filter((m) => m.cmd === ${lit('send')}).map((m) => JSON.parse(m.data))`);
  const saved = () => page.eval(`bridge.findLast((m) => m.cmd === 'save')?.state.prefs`);
  const openLink = () => page.eval(`bridge.findLast((m) => m.cmd === ${lit('connect')}).id`);
  const controlRequests = () => page.eval("bridge.filter(({ cmd }) => cmd === 'control')");
  const controlId = async () => (await controlRequests()).at(-1).id;
  const shells = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'pwsh', name: 'PowerShell 7' }];
  const snapshot = (current) => ({ t: 'shell-settings', shells, current });
  const reply = (id, message) => page.eval(`terminalControlReply(${lit(id)}, ${lit(JSON.stringify(message))})`);
  const connected = (link) => page.eval(`terminalConnected(${lit(link)})`);
  const bindTerminal = async (link, id) => {
    await connected(link);
    for (const message of [{ t: 'bound', id, number: id, shell: 'Git Bash' }, { t: 'attach-ready', id }, { t: 'opened', id, number: id, replay: 0 }]) {
      await page.eval(`terminalMessage(${lit(link)}, false, ${lit(lit(message))})`);
    }
    return link;
  };
  const choose = (name, value) => page.clickText(menu(name) + ' [role=menuitemradio]', value, { exact: true });
  const panel = { name: 'Office PC', enrolled: true, online: true, remote_access: true, workspaces: [] };
  const macPanel = { screen: true, accessibility: true, full_disk_access: true };
  const mountPanel = (state = {}) => page.eval(`render(${lit({ ...panel, ...state })})`);
  const setup = { page: 'welcome', mode: 'install' };
  const rows = [{ id: 1, name: 'Office PC', here: true, attached: true }];
  const status = (list = rows, groups = []) => page.eval(`setTerminalStatus(${lit(list)}, false, 'epoch', ${lit(groups)})`);
  const paneStatus = (...ids) => status(ids.map(id => ({ id, here: true, attached: true, since: 1, name: 'x' })));
  const paneIds = (scope = 'body') => page.eval(`[...document.querySelector(${lit(scope)}).querySelectorAll('[data-pane-id]')].map(el => Number(el.dataset.paneId))`);
  const saves = () => page.eval("bridge.filter(({ cmd }) => cmd === 'save').length");
  return { page, loadHost, loadSettings, loadShell, bindTerminal, controls, mouseClick, press, paneMenuButton, key, button, frames, openLink, connected, macPanel, mountPanel, setup, status, paneStatus, paneIds, saves, evalClick, menu, shown, watchSettingsClose, shownValue, saved, controlRequests, controlId, shells, snapshot, reply, choose, rows, tabsSettled, paneMenuPanel };
}

export function componentInput(page, finger) {
  const point = async selector => {
    await page.eval(`document.querySelector(${lit(selector)}).scrollIntoView({ block: 'center', inline: 'nearest' })`);
    return centre(page, selector);
  };
  const scrollAndPress = async (selector) => {
    const at = await point(selector);
    if (!finger) return click(page, at);
    // The browser sends the click after the touch command has returned.
    await page.eval(`tapped = false; document.addEventListener('click', () => { tapped = true; }, { capture: true, once: true })`);
    await tap(page, at);
    await page.until('tapped', 'tap clicks ' + selector);
  };
  return { point, scrollAndPress, key: keyboardOf(page).key };
}

// Mount each case in a fresh document. The caption needs room for the window buttons.
export async function workspaceModes(t, visit, { languages = ['en'], home = false, session = false, owners = [null] } = {}) {
  const { page, load, loadControllerWindows, loadTerminalTool } = await launch(t);
  for (const lang of languages) for (const phone of [false, true]) for (const overlay of [false, true]) for (const theme of ['light', 'dark']) for (const owner of owners) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] });
    await page.metrics(phone ? (overlay ? 560 : 390) : 1280, 844, phone, 1);
    if (home) {
      await loadControllerWindows({ portrait: phone });
      await page.eval(`import('/js/core/i18n.js').then(m => m.setLanguage('${lang}'))`);
    } else if (session) await load({ lang, portrait: phone });
    // Each mode owns its saved tabs, split positions and computer filter.
    else await loadTerminalTool(lang, { portrait: phone, example: [lang, phone, overlay, theme, owner].join('-') });
    if (overlay) await insets(page, { right: 138, height: 40 });
    await settle(page);
    const mode = [lang, phone ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-');
    const label = owner ? mode + '-' + owner : mode;
    try {
      await visit({ page, lang, phone, mode: label, owner, layer: owner === 'layer', press: controlsOf(page, phone) });
    } catch (error) {
      error.message = label + ' ' + await page.eval("innerWidth + 'x' + innerHeight").catch(() => '') +
        ' caption reservation ' + (overlay ? 138 : 0) + ' ' + error.message;
      throw error;
    }
    await clear();
  }
}

export const fileOwners = ['card', 'layer'];
export const fileModes = (t, visit) => workspaceModes(t, visit, { languages: LANGS, owners: fileOwners });

async function openFilesLayer(page, phone) {
  const more = phone ? '.terminal-portrait-row .dropdown > button' : '.pane.focused [data-pane-action=pane_more]';
  await pressSelector(page, more, phone ? tap : click);
  const label = await page.eval("import('/js/core/i18n.js').then(({ t }) => t('terminal.viewFiles'))");
  const item = `[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent.includes(${lit(label)}))`;
  await page.eval(item + ".scrollIntoView({ block: 'nearest' })");
  await clickSteady(page, item, phone ? tap : click);
}

export async function openFolder(page, layer = false, phone = false, held = false) {
  const root = layer ? '.workspace-layer' : '.view-card';
  if (layer) await openFilesLayer(page, phone);
  else await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))");
  await page.until(visible(root + (held ? ' .files-bar' : ' .files-row')), 'folder');
  return root;
}

export function textSelection(page) {
  const selectAll = () => keyboardOf(page).key('KeyA', { modifiers: 2, commands: ['SelectAll'] });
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
    await hover(page, [left, y]);
    await drag(page, [left, y], [(left + right) / 2, y], [right, y]);
  };
  return { selectAll, selection, selectionEvents, dragText };
}

// Run the timers scheduled by one synchronous input, respecting cancellations.
// Restore the clock before callbacks start any unrelated work.
export async function flushInputTimers(page, input) {
  await page.eval(`(() => {
    const pending = new Map();
    const { setTimeout, clearTimeout } = window;
    let id = 0;
    window.setTimeout = (fn, delay, ...args) => {
      pending.set(--id, () => fn(...args));
      return id;
    };
    window.clearTimeout = timer => pending.delete(timer) || clearTimeout(timer);
    window.flushInput = () => {
      Object.assign(window, { setTimeout, clearTimeout });
      for (const run of pending.values()) run();
      delete window.flushInput;
    };
  })()`);
  try { await input(); }
  finally { await page.eval('flushInput()'); }
}

// Give the fake peer the same input and sound capabilities in each desktop presentation.
export async function desktopControls(page) {
  await page.until("import('/js/frames/app/state.js').then(m => !!m.liveDesktop()?.live)", 'live remote desktop');
  await page.eval(async () => {
    const { CAPS } = await import('/js/core/proto.js');
    const { liveDesktop } = await import('/js/frames/app/state.js');
    const s = liveDesktop();
    const { reportHealth } = await import('/connection-fakes.mjs');
    reportHealth(s.connection.pc);
    s.caps.add(CAPS.AUDIO);
    s.caps.add(CAPS.INPUT);
    s.connection.audioTransceiver = { currentDirection: 'recvonly' };
    s.desktop.applyCaps(false);
  });
  await page.until("import('/js/frames/app/state.js').then(m => m.liveDesktop().link.status.rtt === 12)", 'live toolbar signal');
}

// The toolbar stands at the top of its session and the picture starts under it. In full screen it lies over the picture.
export async function checkToolbar(page, scope = '.session', part = '.toolbar') {
  await settle(page);
  if (part === '.toolbar') await page.until(`[...document.querySelectorAll(${lit(scope)})].some(root => {
    const bar = root.querySelector('.toolbar');
    return bar?.offsetWidth && Math.abs(bar.getBoundingClientRect().top - bar.closest('.session').getBoundingClientRect().top) <= .5;
  })`, 'toolbar revealed');
  const result = await page.eval(async (scope, part) => {
    const root = [...document.querySelectorAll(scope)].find(el => el.querySelector('.toolbar')?.offsetWidth);
    const { liveDesktop } = await import('/js/frames/app/state.js');
    const { desktop: { buttons, picture }, toolbar } = liveDesktop();
    const expected = [buttons.touch, buttons.mouse, buttons.keyboard, buttons.clipboard, picture, buttons.sound, toolbar.full, toolbar.end];
    const actual = [...root.querySelectorAll('.toolbar button.tool')];
    const signal = root.querySelector('.toolbar .desktop-connection');
    const at = signal.getBoundingClientRect(), quality = picture.getBoundingClientRect();
    const surface = root.querySelector('.desktop-surface').getBoundingClientRect();
    const el = root.querySelector(part);
    const box = el.getBoundingClientRect(), session = el.closest('.session');
    return {
      visible: el.checkVisibility({ visibilityProperty: true }) && box.width > 0,
      items: actual.length === expected.length && expected.every((button, i) => button === actual[i]),
      balanced: signal.nextElementSibling === picture && at.height === quality.height && at.top === quality.top && at.right <= quality.left,
      count: root.querySelectorAll('.toolbar').length,
      inTitle: !!document.querySelector('.app-bar .toolbar, .workspace-portrait-bar .toolbar') ||
        [...el.querySelectorAll('button.tool')].some(button => [...document.querySelectorAll('.app-bar button')]
          .some(title => title.ariaLabel === button.ariaLabel && title.offsetWidth)),
      dx: (box.left + box.right - surface.left - surface.right) / 2, dy: box.top - session.getBoundingClientRect().top,
      covered: (session.hasAttribute('data-full') ? box.top : box.bottom) - surface.top,
    };
  }, scope, part);
  assert.ok(result.items && result.balanced && result.visible && !result.inTitle && result.count === 1 && Math.abs(result.dx) <= .5 && Math.abs(result.dy) <= .5 && Math.abs(result.covered) <= .5,
    scope + ' ' + part + ' ' + JSON.stringify(result));
}

export async function checkToast(page) {
  await page.until(visible('.toast'), 'toast in sight');
  await settle(page);
  const [bottom, edge] = await page.eval(() => {
    const toast = document.querySelector('.toast').getBoundingClientRect();
    const pads = [...document.querySelectorAll('.keypad')].map(el => el.getBoundingClientRect()).filter(r => r.height);
    return [toast.bottom, Math.min(visualViewport.offsetTop + visualViewport.height, ...pads.map(r => r.top))];
  });
  assert.ok(edge - bottom >= 8 && edge - bottom <= 48, 'toast bottom ' + bottom + ', available edge ' + edge);
}
