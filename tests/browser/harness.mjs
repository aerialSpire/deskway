import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lit, Page, spawnHeadlessChrome, waitFor } from '../e2e/harness.mjs';

const hostRoot = fileURLToPath(new URL('../../host/', import.meta.url));
const terminalPage = '/host/src/ui/terminal.html';
const staticRoot = fileURLToPath(new URL('../../web/static/', import.meta.url));
const types = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2' };
const chrome = process.env.CHROME || {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] || 'google-chrome';

export async function launch(t) {
  const files = new Map([
    ['/terminal.html', fileURLToPath(new URL('./terminal.html', import.meta.url))],
    ['/terminal-fixture.mjs', fileURLToPath(new URL('./terminal-fixture.mjs', import.meta.url))],
    ['/proto/password-unicode.js', fileURLToPath(new URL('../../proto/password-unicode.js', import.meta.url))],
  ]);
  for (const file of await readdir(staticRoot, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    files.set('/' + relative(staticRoot, path).split(sep).join('/'), path);
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === terminalPage) {
      const requested = url.searchParams.get('lang');
      const lang = ['en', 'zh-Hans', 'zh-Hant'].includes(requested) ? requested : 'en';
      const dict = JSON.parse(await readFile(join(hostRoot, 'i18n', lang + '.json'), 'utf8'));
      const pageScript = await readFile(join(hostRoot, 'src/ui/page.js'), 'utf8');
      const page = await readFile(join(hostRoot, 'src/ui/terminal.html'), 'utf8');
      const bridge = `window.I18N = ${lit({ lang, dict })};
        window.bridge = [];
        window.ipc = { postMessage: (text) => bridge.push(JSON.parse(text)) };`;
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(page.replace('<!--design-->', '<link rel="stylesheet" href="/design.css">')
        .replace('<!--page-->', () => `<script>${bridge}${pageScript}</script>`));
      return;
    }
    const native = url.pathname.match(/^\/host\/src\/ui\/(terminal(?:-layout|-settings)?\.js)$/);
    const asset = url.pathname.replace(/^\/host\/src\/ui\/(?=js\/|vendor\/)/, '/').replace(/^\/web\/static\//, '/');
    const path = native ? join(hostRoot, 'src/ui', native[1]) : files.get(asset);
    const bytes = path && await readFile(path).catch(() => null);
    if (!bytes) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' }).end(bytes);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/terminal.html`;

  const profile = await mkdtemp(join(await realpath(tmpdir()), 'deskway-browser-'));
  const browser = spawnHeadlessChrome(chrome, profile, 0);
  let launchError, page;
  browser.on('error', (error) => { launchError = error; });
  const exited = new Promise((resolve) => browser.once('close', resolve));
  t.after(async () => {
    if (page && browser.exitCode === null) await page.send('Browser.close').catch(() => browser.kill());
    else browser.kill();
    await exited;
    page?.ws.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 6 });
  });
  const port = await waitFor(async () => {
    if (launchError) throw launchError;
    if (browser.exitCode !== null) throw new Error(`Chrome exited with ${browser.exitCode}`);
    const contents = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    return contents.split('\n')[0];
  }, 'Chrome DevTools');
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  page = await Page.open((await targets()).find((target) => target.type === 'page'));
  await page.metrics(390, 844, true);
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  let loadNumber = 0;
  return {
    page,
    async loadSettings(lang, w, h) {
      await page.metrics(w, h, false);
      const visit = new URL(terminalPage, url);
      visit.searchParams.set('lang', lang);
      visit.searchParams.set('run', ++loadNumber);
      await page.send('Page.navigate', { url: visit.href });
      await page.until(`location.href === ${lit(visit.href)} && bridge.some((m) => m.cmd === ${lit('ready')})`, 'host terminal fixture');
      await page.eval(`initShell(false, ${lit(['Consolas', 'Cascadia Mono'])}, null, 0)`);
    },
    async load({ attach = false } = {}) {
      // A new Preferences tab can leave this one hidden and xterm waiting to render.
      await page.send('Page.bringToFront');
      const visit = new URL(url);
      visit.searchParams.set('run', ++loadNumber);
      if (attach) visit.searchParams.set('attach', '1');
      await page.send('Page.navigate', { url: visit.href });
      await page.until(`location.href === ${lit(visit.href)} && !!window.fixture?.${attach ? 'term' : 'revealed'}`, 'terminal fixture');
    },
    async openPreferences() {
      const { result: { targetId } } = await page.send('Target.createTarget', { url });
      const tab = await Page.open((await targets()).find((target) => target.id === targetId));
      t.after(() => tab.ws.close());
      await tab.until('!!window.fixture?.term', 'preferences fixture');
      await tab.eval('fixture.showPreferences()');
      return tab;
    },
  };
}
