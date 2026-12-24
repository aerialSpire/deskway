import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lit } from '../e2e/harness.mjs';

const hostRoot = fileURLToPath(new URL('../../host/', import.meta.url));
const hostPages = new Set(['panel', 'setup', 'terminal', 'overlay']);
const hostPage = (name) => '/host/src/ui/' + name + '.html';
const staticRoot = fileURLToPath(new URL('../../web/static/', import.meta.url));
const types = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

export async function serveFixtures() {
  const files = new Map([
    ['/components.html', fileURLToPath(new URL('./components.html', import.meta.url))],
    ['/components-fixture.mjs', fileURLToPath(new URL('./components-fixture.mjs', import.meta.url))],
    ['/terminal.html', fileURLToPath(new URL('./terminal.html', import.meta.url))],
    ['/terminal-fixture.mjs', fileURLToPath(new URL('./terminal-fixture.mjs', import.meta.url))],
    ['/touch-terminal-double.mjs', fileURLToPath(new URL('./touch-terminal-double.mjs', import.meta.url))],
    ['/controller-shell-fixture.mjs', fileURLToPath(new URL('./controller-shell-fixture.mjs', import.meta.url))],
    ['/inspected-devices.mjs', fileURLToPath(new URL('./inspected-devices.mjs', import.meta.url))],
    ['/connection-fakes.mjs', fileURLToPath(new URL('../unit/connection-fakes.mjs', import.meta.url))],
    ['/proto/password-unicode.js', fileURLToPath(new URL('../../proto/password-unicode.js', import.meta.url))],
  ]);
  for (const file of await readdir(staticRoot, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    files.set('/' + relative(staticRoot, path).split(sep).join('/'), path);
  }
  const nativeRoot = join(hostRoot, 'src/ui');
  // The host keeps its own copy of the web parts it uses (host/src/ui/web): its pages never load the controller's.
  const hostWeb = join(nativeRoot, 'web');
  const languages = (await readdir(join(hostRoot, 'i18n'))).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  const pageScript = await readFile(join(nativeRoot, 'page.js'), 'utf8');
  const font = (await readFile(join(hostWeb, 'fonts/InterVariable-latin.woff2'))).toString('base64');
  const design = (await readFile(join(hostWeb, 'design.css'), 'utf8')).replace('fonts/InterVariable-latin.woff2', `data:font/woff2;base64,${font}`);
  const hostDesign = await readFile(join(hostWeb, 'design-host.css'), 'utf8');
  const server = createServer(async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/controller-shell.html' || url.pathname === '/controller-windows.html') {
      const page = await readFile(join(staticRoot, 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page
        .replace(/<template id="client-head">([\s\S]*?)<\/template>/, '$1')
        .replace('<script type="module" src="js/client.js" id="client-entry"></script>', '')
        .replace('<link rel="preload" href="<!--build-path-->" as="fetch" crossorigin="anonymous">', '')
        .replace('<!--app-mark-->', '/icons/mark-controller.svg')
        .replace('</head>', '<link rel="stylesheet" href="/vendor/xterm.css"></head>')
        .replace('</body>', '<script type="module">import { preparePage } from "/js/page-head.js"; preparePage();</script>' +
          '<script type="module" src="/controller-shell-fixture.mjs"></script></body>'));
      return;
    }
    const name = url.pathname.match(/^\/host\/src\/ui\/(\w+)\.html$/)?.[1];
    if (hostPages.has(name)) {
      const requested = url.searchParams.get('lang');
      const lang = languages.includes(requested) ? requested : 'en';
      const readTexts = async (dir, l) => JSON.parse(await readFile(join(dir, l + '.json'), 'utf8'));
      const [english, local] = await Promise.all(['en', lang].map(async (l) => ({
        ...await readTexts(join(hostRoot, 'i18n'), l),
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
    const hostAsset = url.pathname.match(/^\/host\/src\/ui\/((?:fonts|icons|js|vendor)\/[\w./-]+|shell\.css)$/)?.[1];
    const path = native ? join(hostRoot, 'src/ui', native[1]) : hostAsset ? join(hostWeb, hostAsset) : files.get(url.pathname);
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
