import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lit, Page, spawnHeadlessChrome, waitFor } from '../e2e/harness.mjs';

const hostRoot = fileURLToPath(new URL('../../host/', import.meta.url));
const hostPages = new Set(['panel', 'setup', 'terminal', 'overlay']);
const hostPage = (name) => '/host/src/ui/' + name + '.html';
const staticRoot = fileURLToPath(new URL('../../web/static/', import.meta.url));
const types = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const chrome = process.env.CHROME || {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] || 'google-chrome';

export async function serveFixtures() {
  const files = new Map([
    ['/components.html', fileURLToPath(new URL('./components.html', import.meta.url))],
    ['/components-fixture.mjs', fileURLToPath(new URL('./components-fixture.mjs', import.meta.url))],
    ['/terminal.html', fileURLToPath(new URL('./terminal.html', import.meta.url))],
    ['/terminal-fixture.mjs', fileURLToPath(new URL('./terminal-fixture.mjs', import.meta.url))],
    ['/controller-shell-fixture.mjs', fileURLToPath(new URL('./controller-shell-fixture.mjs', import.meta.url))],
    ['/connection-fakes.mjs', fileURLToPath(new URL('../unit/connection-fakes.mjs', import.meta.url))],
    ['/proto/password-unicode.js', fileURLToPath(new URL('../../proto/password-unicode.js', import.meta.url))],
  ]);
  for (const file of await readdir(staticRoot, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    files.set('/' + relative(staticRoot, path).split(sep).join('/'), path);
  }
  const nativeRoot = join(hostRoot, 'src/ui');
  const languages = (await readdir(join(hostRoot, 'i18n'))).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  const pageScript = await readFile(join(nativeRoot, 'page.js'), 'utf8');
  const font = (await readFile(join(staticRoot, 'fonts/InterVariable-latin.woff2'))).toString('base64');
  const design = (await readFile(join(staticRoot, 'design.css'), 'utf8')).replace('fonts/InterVariable-latin.woff2', `data:font/woff2;base64,${font}`);
  const hostDesign = await readFile(join(staticRoot, 'design-host.css'), 'utf8');
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/controller-shell.html') {
      const page = await readFile(join(staticRoot, 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page
        .replace('</head>', '<link rel="stylesheet" href="/vendor/xterm.css"></head>')
        .replace('src="js/main.js"', 'src="/controller-shell-fixture.mjs"'));
      return;
    }
    const name = url.pathname.match(/^\/host\/src\/ui\/(\w+)\.html$/)?.[1];
    if (hostPages.has(name)) {
      const requested = url.searchParams.get('lang');
      const lang = languages.includes(requested) ? requested : 'en';
      const readTexts = async (dir, l) => JSON.parse(await readFile(join(dir, l + '.json'), 'utf8'));
      const [english, local] = await Promise.all(['en', lang].map(async (l) => ({
        ...await readTexts(join(hostRoot, 'i18n'), l), ...await readTexts(join(staticRoot, 'i18n/shared'), l),
      })));
      const dict = { ...english, ...local };
      const page = await readFile(join(nativeRoot, name + '.html'), 'utf8');
      const bridge = `window.I18N = ${lit({ lang, dict })};
        window.bridge = [];
        window.ipc ??= { postMessage: (text) => bridge.push(JSON.parse(text)) };
        ${url.searchParams.has('transfer') ? 'window.deskwayTransfer = true;' : ''}
        const LANGUAGES = ${lit(languages)};`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page.replace('<!--design-->', () => `<style>${design}\n${hostDesign}</style>`)
        .replace('<!--page-->', () => `<script>${bridge}${pageScript}</script><script type="module">import { installFocusRule } from "./js/ui/focus.js"; import { installClipTips } from "./js/ui/tip.js"; installFocusRule(); installClipTips();</script><script type="module" src="./page-context.js"></script>`));
      return;
    }
    const native = url.pathname.match(/^\/host\/src\/ui\/((?:lang|page-context|window-buttons|terminal|shell-(?:bridge|chrome|settings))\.js)$/);
    const asset = url.pathname.replace(/^\/host\/src\/ui\/(?=fonts\/|js\/|vendor\/|shell\.css$)/, '/');
    const path = native ? join(hostRoot, 'src/ui', native[1]) : files.get(asset);
    const bytes = path && await readFile(path).catch(() => null);
    if (!bytes) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' }).end(bytes);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    url: origin + '/terminal.html',
    hostUrl(name, lang) {
      const url = new URL(hostPage(name), origin);
      url.searchParams.set('lang', lang);
      return url;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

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
  const browser = spawnHeadlessChrome(chrome, profile, 0, webgl ? ['--enable-unsafe-swiftshader'] : []);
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
        const rows = list?.map((row) => ({ group: home.id, workspace_group: row.group ?? home.id, ...row }));
        const definitions = rows?.some((row) => row.group === home.id) && !groups.some(({ id }) => id === home.id)
          ? [...groups, home] : groups;
        publish(rows, locked, epoch, definitions);
      };
    })()`);
  };
  return {
    page, loadHost,
    async loadComponents({ lang, theme, width, height, touch }) {
      const visit = new URL('components.html', url);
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
    async loadTerminalTool(lang = 'en', { allHeld = false, portrait = false, example } = {}) {
      const visit = new URL('controller-shell.html', url);
      visit.searchParams.set('lang', lang);
      if (allHeld) visit.searchParams.set('held', '1');
      if (portrait) visit.searchParams.set('portrait', '1');
      if (example) visit.searchParams.set('example', example);
      visit.searchParams.set('run', ++loadNumber);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: portrait, maxTouchPoints: portrait ? 5 : 1 });
      await page.send('Page.navigate', { url: visit.href });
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
    async load({ attach = false, lang = 'en', os = 'windows' } = {}) {
      // A new Preferences tab can leave this one hidden and xterm waiting to render.
      await page.send('Page.bringToFront');
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const visit = new URL(url);
      visit.searchParams.set('run', ++loadNumber);
      if (lang !== 'en') visit.searchParams.set('lang', lang);
      if (attach) visit.searchParams.set('attach', '1');
      if (os !== 'windows') visit.searchParams.set('os', os);
      await page.send('Page.navigate', { url: visit.href });
      await page.until(`location.href === ${lit(visit.href)} && !!window.fixture?.${attach ? 'term' : 'revealed'}`, 'terminal fixture');
    },
    async openPreferences() {
      const tab = await newPage(browserContextId, url);
      pages.push(tab);
      await tab.until('!!window.fixture?.term', 'preferences fixture');
      await tab.eval('fixture.showPreferences()');
      return tab;
    },
  };
}
