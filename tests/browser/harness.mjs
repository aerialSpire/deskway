import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lit, Page, spawnHeadlessChrome, waitFor } from '../e2e/harness.mjs';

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
    const path = files.get(req.url.split('?')[0]);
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
    async load() {
      const visit = `${url}?run=${++loadNumber}`;
      await page.send('Page.navigate', { url: visit });
      await page.until(`location.href === ${lit(visit)} && !!window.fixture?.term`, 'terminal fixture');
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
