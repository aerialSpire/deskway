// The shared harness of the end-to-end tests: a headless browser driven over the Chrome
// DevTools Protocol, pages of the client, the test host's tools, and the checks' results.
// Tests read and drive the client through `window.__deskway` (web/static/js/frames/app/test-api.js) and
// its elements. Reports video metrics only; it never saves screen frames.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { readFileSync, readlinkSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { connect as pipeConnect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { waitFor } from '../browser-input.mjs';
import { freePort } from '../ports.mjs';

export { centre, click, hover, keyboardOf, pickLang, settle, settled, swipe, tap, touch, waitFor } from '../browser-input.mjs';

export { sleep };

// Clicks the element under `selector` whose text is exactly `label`.
export async function clickLabel(p, selector, label) {
  if (!await p.clickText(selector, label, { exact: true })) throw new Error(`could not click ${label}`);
}

export { LANGS } from '../../web/static/js/core/language.js';
import { LANGS } from '../../web/static/js/core/language.js';

// The catalogs of the web client and of the host, each language as the programs load it: over
// English, which fills what it lacks (web/static/js/core/i18n.js, host/src/i18n.rs).
const readJson = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const catalogs = (dir) => Object.fromEntries(LANGS.map((l) => [l, {
  ...readJson(`${dir}/en.json`), ...readJson(`${dir}/${l}.json`),
}]));
export const WEB_TEXTS = catalogs('web/static/i18n');
export const HOST_TEXTS = catalogs('host/i18n');

// The words for `key` in `lang` of `texts`, made the way web/static/js/core/i18n.js makes them: a
// numeric `params.n` picks the plural form, and `params` fill the {name} placeholders. A key no
// catalog has is the test's mistake, so it throws.
export function words(key, params, { lang = 'en', texts = WEB_TEXTS } = {}) {
  const cat = texts[lang];
  let s;
  if (params && typeof params.n === 'number') {
    const form = new Intl.PluralRules(lang).select(params.n);
    s = cat[`${key}.${form}`] ?? cat[`${key}.other`];
  }
  s ??= cat[key];
  if (s === undefined) throw new Error(`no text "${key}" in ${lang}`);
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s;
}

// Pages run in English unless a check asks for another language: `t` is the web client's words
// in English, and `q` the same as a literal for the page (`lit` below).
export const t = (key, params) => words(key, params);
export const q = (key, params) => lit(t(key, params));
export const clientModule = (name) => `new URL(${lit(name)}, document.querySelector('script[src$="/js/client.js"]').src).href`;
// A value from outside the test (a computer's id or name) as a literal in an expression evaluated on the page:
// JSON, with every character that could end a script or a line written as its escape.
export const lit = (value) => JSON.stringify(value).replace(/[<>\/\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// A device's AI control and one choice of its open menu, as expressions.
export const aiPicker = (id) => `document.querySelector('[data-ai-level=${lit(id)}]')`;
export const aiChoice = (level) => `document.querySelector('.menu:popover-open [data-level=${level}]')`;
// What it says while no label stands beside it (My devices), or with one (the device's page).
export const aiSays = (id, level) => `${lit([words('access.aiIs', { level: words(`access.level.${level}`) }), words(`access.level.${level}`)])}.includes(${aiPicker(id)}?.textContent)`;

// The longest fixed part of a text with placeholders: what the page shows whatever fills them.
export const fixed = (key, opts) => words(key, undefined, opts).split(/\{\w+\}/).map((x) => x.trim()).reduce((a, b) => (b.length > a.length ? b : a));

const processIdentity = (pid) => spawnSync('/bin/ps', ['-p', String(pid), '-o', 'lstart=,comm='], { encoding: 'utf8' }).stdout?.trim();

// A computer's page: pressing a screen takes over (the first display, or the only picture).
// SCREENS is true once it shows; TAKE_OVER presses it.
const DISPLAY_TILE = '.display-tile';
const SINGLE_PREVIEW = '.preview.clickable';
export const SCREEN_SELECTOR = `${DISPLAY_TILE}, ${SINGLE_PREVIEW}`;
const SCREEN = `document.querySelector(${lit(SCREEN_SELECTOR)})`;
export const SCREENS = `!!${SCREEN}`;
export const TAKE_OVER = `${SCREEN}.click()`;

// What a desktop says in place of its picture: its state card over the tool's place
// (frames/workspace/notice.js), in the workspace or in the computer's own window.
export const NOTICE_TITLE = `document.querySelector('.empty[data-over] h2')?.textContent || ''`;
export const pressNotice = (p, label) => clickLabel(p, '.empty[data-over] .empty-actions button', label);

// A page shows its start view with the account's computers. Before that nothing can be pressed: what is
// opened while the page still enters its start view gives way to it.
export const STARTED = `d?.view() !== 'login' && d.devices().length > 0`;

// The ⋯ at the end of a computer's page title.
export const COMPUTER_MORE = '[data-page=detail] .heading-end .dropdown > button';

// The detail page has either one preview button or a map with a button for each display.
export function detailPreview(displays) {
  const buttons = displays.length > 1 ? `.display-map button${DISPLAY_TILE}` : `button${SINGLE_PREVIEW}`;
  const ready = `(() => {
    const buttons = [...document.querySelectorAll(${lit(buttons)})];
    return buttons.length === ${Math.max(1, displays.length)} && buttons.every((button) => {
      const image = button.querySelector('img');
      return !button.disabled && image && !image.hidden && image.naturalWidth > 0;
    });
  })()`;
  return { buttons, ready };
}

// Options from the command line (see run.mjs). Ports are parameters, so several runs can go
// side by side: --devtools-port for the browser, --url for the server.
export function options(argv = process.argv) {
  const arg = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? undefined : argv[i + 1];
  };
  const need = (name) => {
    const v = arg(name);
    if (!v) throw new Error(`--${name} is required`);
    return v;
  };
  return {
    browser: need('browser'),
    url: need('url').replace(/\/$/, ''),
    user: arg('user'),
    password: arg('password-file') ? readFileSync(arg('password-file'), 'utf8').trim() : undefined,
    hostExe: arg('host-exe'),
    hostHome: arg('home'),
    outDir: arg('out'),
    // Optional: the server's executable and data file, for issuing admin links and restarting during a session.
    serverExe: arg('server-exe'),
    serverState: arg('server-state'),
    relayTLS: argv.includes('--relay-tls'),
    browserArgs: argv.filter((v) => v.startsWith('--browser-arg=')).map((v) => v.slice('--browser-arg='.length)),
    port: Number(arg('devtools-port') || 9333),
    areas: arg('areas') ? arg('areas').split(',').map((x) => x.trim()).filter(Boolean) : null,
  };
}

// One page (or the browser itself) over the DevTools protocol.
export class Page {
  constructor(ws, h) { this.ws = ws; this.h = h; this.id = 0; this.waiting = new Map(); this.errors = []; }

  static async open(target, h) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const p = new Page(ws, h);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && p.waiting.has(m.id)) { p.waiting.get(m.id)(m); p.waiting.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') p.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    };
    await p.send('Page.enable');
    await p.send('Runtime.enable');
    return p;
  }

  // A command the browser never answers fails the run instead of hanging it.
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.waiting.delete(id); rej(new Error(`no answer to ${method} within 60 s`)); }, 60000);
      this.waiting.set(id, (m) => { clearTimeout(timer); res(m); });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  // Page functions run without their Node closure. Pass data as a single JSON argument list.
  eval(code, ...args) { return this.evaluate(code, args); }

  // As a person's press, without which a page may not go full screen or float a picture.
  pressed(code, ...args) { return this.evaluate(code, args, { userGesture: true }); }

  async evaluate(code, args, options) {
    if (typeof code === 'function') code = `(${code})(...${lit(args)})`;
    const r = await this.send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, ...options });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result?.result?.value;
  }

  // The value of an expression with `d` (the test API) and `s` (the open session, or null).
  v(expr) {
    return this.eval(`(async () => { const d = window.__deskway; const s = d && d.session(); return (${expr}); })()`);
  }

  async until(expr, label, ms = 15000) {
    await waitFor(() => this.v(expr).catch(() => false), async () => {
      const body = await this.eval('document.body.innerText.slice(0, 300)');
      const at = await this.v('JSON.stringify({ view: d?.view(), session: s?.info(), history: history.state, dialogs: [...document.querySelectorAll("dialog[open]")].map((e) => e.innerText) })').catch((e) => e.message);
      return `${label}\nat: ${at}\npage: ${body}\nerrors: ${this.errors.join(' | ')}`;
    }, ms);
  }

  // Clicks the first `sel` whose text contains `text` (`exact`: is `text`). False when none.
  clickText(sel, text, { exact = false } = {}) {
    const match = exact ? `e.textContent === ${lit(text)}` : `e.textContent.includes(${lit(text)})`;
    return this.eval(`(() => { const b = [...document.querySelectorAll(${lit(sel)})].find((e) => ${match}); if (!b) return false; b.click(); return true; })()`);
  }

  metrics(width, height, mobile = false, scale = mobile ? 3 : 1) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  }

  // Layout screenshots hide remote content: video, thumbnails, display previews and terminal.
  async shot(name, width, height) {
    // A tab in the background never finishes a screenshot.
    if (await this.eval('document.hidden')) await this.send('Page.bringToFront');
    await this.metrics(width, height, false, 1);
    const remote = 'video, img[data-thumb], img[data-screen-thumb], .terminal-surface';
    const hidden = await this.eval(`(() => { const all = [...document.querySelectorAll(${lit(remote)})]; all.forEach((e) => { e.style.visibility = 'hidden'; }); return all.every((e) => getComputedStyle(e).visibility === 'hidden'); })()`);
    if (!hidden) throw new Error('could not hide remote pixels; refusing to take a screenshot');
    await sleep(200);
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    await this.eval(`document.querySelectorAll(${lit(remote)}).forEach((e) => { e.style.visibility = ''; })`);
    if (this.h.opts.outDir) writeFileSync(join(this.h.opts.outDir, `${name}.png`), Buffer.from(r.result.data, 'base64'));
  }
}

// Pages start in a known language (English unless asked) with the test API on, both
// set before the client loads: most checks read the page's words. Set again on every load.
// Sessions use a caps double so the input and file interfaces are exercised on any desktop
// host: all a computer can have, so not the touch screen of a phone or tablet. The lifecycle
// area also checks the real desktop hello against the advertised caps.
const COMPUTER_CAPS = JSON.parse(readFileSync(new URL('../../proto/messages.json', import.meta.url), 'utf8')).capabilities.filter((c) => c.who === 'host' && c.name !== 'touch').map((c) => c.name);
const startScript = (lang) => `try { localStorage.setItem('deskway.test', '1'); localStorage.setItem('deskway.test.caps', ${JSON.stringify(JSON.stringify(COMPUTER_CAPS))}); ${lang ? `localStorage.setItem('deskway.lang', ${JSON.stringify(lang)});` : ''} } catch {}`;

// Runs `code` with the test API as `d` as soon as the page `p` loads next has it, before it signs in or connects.
export const atStart = (p, code) => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, '__deskway', {
  configurable: true, set(d) { Object.defineProperty(window, '__deskway', { value: d }); ${code}; } });` });

// Presses a desktop tool on the picture by the name in its tip (an icon has no words).
export const pressTool = (p, label) => p.pressed((name) => {
  const button = [...document.querySelectorAll('.terminal-tool .toolbar button')].find((item) => item.dataset.tip === name);
  button?.click();
  return !!button;
}, label);

// The browser sees a mouse, whatever this machine has (a touch screen makes hover rules vanish);
// touch emulation turns it into a touch screen where a test wants one. Blink's pointer types:
// fine 4; hover types: hover 2.
const MOUSE = '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2';

export function spawnHeadlessChrome(chrome, profile, port, args = []) {
  return spawn(chrome, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, MOUSE,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', ...args, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
}

// `deskway-host pair` prints cli.pair_code, in any language; the code follows its fixed start.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---- signing in ----

// The sign-in page of `p`: the account name and password typed, then "Sign in".
export const signIn = (p, { user, password }) => p.eval(`(() => {
  const [u, pw] = document.querySelectorAll('.login input');
  u.value = ${lit(user)}; pw.value = ${lit(password)};
  document.querySelector('.login button[type="submit"]').click();
})()`);

const runCommand = promisify(execFile);

export async function issueAdminLink(exe, state, origin) {
  if (!exe || !state) throw new Error('issuing an admin link requires --server-exe and --server-state');
  const { stdout } = await runCommand(exe, ['admin-link', '-data', state, '-url', origin], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const url = new URL(stdout.trim());
  if (url.origin !== new URL(origin).origin || url.pathname !== '/setup' || !url.hash.startsWith('#c=')) {
    throw new Error('admin-link did not print an account link for this server');
  }
  return url.href;
}

export async function openSetup(p, url) {
  await p.send('Page.navigate', { url });
  await p.until("!!document.querySelector('form.setup input[type=password]')", 'account setup form');
}

export async function submitSetup(p, { user, password, again = password }) {
  await p.eval(`(() => {
    const form = document.querySelector('form.setup');
    const name = form.querySelector('input[autocomplete=username]');
    if (!name.readOnly) name.value = ${lit(user ?? '')};
    const [pass, again] = form.querySelectorAll('input[type=password]');
    pass.value = ${lit(password)};
    again.value = ${lit(again)};
    form.requestSubmit();
  })()`);
}

export async function redeemSetup(p, url, account) {
  await openSetup(p, url);
  await submitSetup(p, account);
  await p.until("!!document.querySelector('.app-bar[data-signed-in] .app-bar-account')", 'signed in through the account link');
}

// ---- test doubles in the page, for the session open on `p` ----

// A decodable image File, made in the page for either the picker or the clipboard stub.
export const imageFile = (type = 'image/png', width = 32, height = 32) => `(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = ${width};
  canvas.height = ${height};
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, ${lit(type)}));
  return new File([blob], 'picture.' + blob.type.split('/')[1], { type: blob.type });
})()`;

// A computer on the file channel, instead of the real one: it answers a put with ready, and the
// bytes with done. Its state is `window.__files`: `sent` (the messages it got), `put` (the
// latest), `bin` (bytes of it so far), `firstBytes` (its first eight bytes),
// `delay` (ms before each answer), `silent` (no answers).
// `s.useFileChannel(null)` puts the real channel back.
export const fakeFileChannel = (p, { silent = false } = {}) => p.eval(`(() => {
  const f = window.__files = { sent: [], put: null, bin: 0, firstBytes: [], need: 0, delay: 0, silent: ${!!silent} };
  // The session it was made for: answers that arrive after it has gone go nowhere.
  const session = __deskway.session();
  const answer = (m) => setTimeout(() => session.fromFiles(JSON.stringify(m)), f.delay);
  session.useFileChannel({
    readyState: 'open', bufferedAmount: 0, addEventListener() {},
    send(d) {
      if (typeof d !== 'string') {
        if (f.firstBytes.length < 8) f.firstBytes.push(...new Uint8Array(d).subarray(0, 8 - f.firstBytes.length));
        f.bin += d.byteLength;
        if (f.bin === f.need && !f.silent) answer({ t: 'done', id: f.put.id, names: f.put.items.map((i) => i.n) });
        return;
      }
      const m = JSON.parse(d);
      f.sent.push(m);
      if (m.t !== 'put') return;
      f.put = m; f.bin = 0; f.firstBytes = []; f.need = m.items.reduce((n, i) => n + i.s, 0);
      if (!f.silent) answer({ t: 'ready', id: m.id });
    },
  });
})()`);

// This device's clipboard, never touched: `window.__clip.items` is what it holds, as [mime,
// data] pairs; `writes` what the page put on it ([kind, text or size]); `reads` how often it was
// read; `deny` refuses reads. `writeTextCalls` counts background attempts and `writeDeny`
// refuses them. `writeCalls` records the MIME types passed to each `write()`; `itemWriteDeny`
// refuses those writes. `window.__blobs` lists the sizes of blobs given object URLs.
export const clipboardStub = (p, { deny = false, writeDeny = false } = {}) => p.eval(`(() => {
  const c = window.__clip = { items: [], writes: [], writeCalls: [], writeTextCalls: 0, reads: 0, deny: ${!!deny}, writeDeny: ${!!writeDeny}, itemWriteDeny: false };
  const nav = navigator.clipboard;
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (options) => options.name === 'clipboard-read' ? Promise.resolve({ state: 'prompt' }) : query(options);
  nav.read = async () => {
    c.reads += 1;
    if (c.deny) throw new DOMException('denied', 'NotAllowedError');
    return c.items.map(([type, data]) => ({ types: [type], getType: async () => (data instanceof Blob ? data : new Blob([data], { type })) }));
  };
  nav.readText = async () => '';
  nav.writeText = async (text) => {
    c.writeTextCalls += 1;
    if (c.writeDeny) throw new DOMException('denied', 'NotAllowedError');
    c.writes.push(['text', text]);
  };
  nav.write = async (items) => {
    c.writeCalls.push(items.flatMap((item) => item.types));
    if (c.itemWriteDeny) throw new DOMException('denied', 'NotAllowedError');
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type === 'text/plain') {
          c.items = [[type, blob]];
          c.writes.push(['text', await blob.text()]);
        } else if (type === 'image/png') {
          c.writes.push(['image', blob.size]);
        }
      }
    }
  };
  window.__blobs = [];
  const o = URL.createObjectURL;
  URL.createObjectURL = (b) => { window.__blobs.push(b.size); return o(b); };
})()`);

export async function returnToPage(p, background) {
  await background.send('Page.bringToFront');
  await p.until(`document.visibilityState === 'hidden'`, 'page in the background');
  await p.send('Page.bringToFront');
  await p.until(`document.visibilityState === 'visible'`, 'page back in front');
}

export const sessionCardLayout = (p, card) => p.v(`(() => {
  const el = s.el.${card};
  const label = el?.querySelector('.x-name');
  if (!label) return { ok: false, detail: 'card missing' };
  const r = el.getBoundingClientRect(), st = s.el.stage.getBoundingClientRect();
  const oneLine = getComputedStyle(el).flexWrap === 'nowrap'
    && label.getBoundingClientRect().height <= parseFloat(getComputedStyle(label).lineHeight);
  const inside = r.left >= st.left && r.right <= st.right && r.top >= st.top && r.bottom <= st.bottom;
  const stageWidth = st.width;
  if (el.matches('.transfer-feedback')) {
    const trigger = document.querySelector('.transfer-trigger').getBoundingClientRect();
    const clear = trigger.bottom <= r.top || trigger.top >= r.bottom || trigger.left >= r.right || trigger.right <= r.left;
    return { ok: clear && oneLine && el.scrollWidth <= el.clientWidth && r.left >= 0 && r.right <= innerWidth
      && r.top >= 0 && r.bottom <= innerHeight && [...el.querySelectorAll('button')].every(button => button.clientWidth > 0),
      detail: label.textContent + ' (' + r.width + ' px, clear of trigger: ' + clear + ')' };
  }
  const preview = el.querySelector(':scope > .x-detail');
  if (preview && el.matches('.clip-note')) {
    const body = preview.getBoundingClientRect(), action = el.querySelector('.primary').getBoundingClientRect();
    return { ok: inside && oneLine && r.width === Math.min(320, stageWidth - 16)
      && body.top >= action.bottom && body.width >= r.width - 28 && preview.scrollWidth <= preview.clientWidth,
      detail: preview.textContent + ' (' + body.width + ' px, card ' + r.width + ' px)' };
  }
  const width = r.width === Math.min(300, Math.min(360, stageWidth - 16));
  return { ok: oneLine && inside && width && label.scrollWidth <= label.clientWidth,
    detail: label.textContent + ' (' + label.scrollWidth + '/' + label.clientWidth + ' px, card ' + r.width + ' px)' };
})()`);

// The transfer card, on a file channel that never answers: two files under way and one more
// waiting. Checks it fits in one small line; `endTransferCard` takes it away again.
export async function transferCard(h, p, lang, where) {
  await fakeFileChannel(p, { silent: true });
  await p.v(`(s.sendFiles([new File(['a'], 'Q3 Report.PDF'), new File(['b'], 'Notes.TXT')]), s.sendFiles([new File(['c'], 'Plan.TXT')]))`);
  await p.until(`!!s.el.xferCard`, `${lang}: transfer card`, 3000);
  const { ok, detail } = await sessionCardLayout(p, 'xferCard');
  h.check(`${lang}: the transfer card fits in one small line ${where}`, ok, detail);
}
export const endTransferCard = (p) => p.v(`(s.dropQueue(), s.cancelTransfer(), s.dismissTransfer(), s.useFileChannel(null))`);

// Everything a run shares: options, results, the browser, the pages made so far, and what the
// areas leave for each other: `h.a`, the first device, and `h.hostId`, the test computer (both
// from the auth area); `h.b`, that device's second tab (secondPage).
export class Harness {
  constructor(opts) {
    this.opts = opts;
    this.results = [];
    this.skips = [];
    this.pages = [];
    this.programs = [];
    this.devtools = `http://127.0.0.1:${opts.port}`;
  }

  check(name, ok, detail = '') {
    this.results.push({ name, ok: !!ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  }

  skip(name, reason) {
    this.skips.push({ name, reason });
    console.log(`SKIP  ${name}  (${reason})`);
  }

  // Every process the tests start runs without a window (windowsHide): no console pops up on
  // the desktop of whoever runs them.
  async launch() {
    this.profile = mkdtempSync(join(tmpdir(), 'deskway-e2e-'));
    this.browser = spawnHeadlessChrome(this.opts.browser, this.profile, this.opts.port, [
      '--autoplay-policy=no-user-gesture-required',
      ...this.opts.browserArgs,
      // The browser is a desktop with a mouse and no touch screen, whatever machine runs the
      // tests (a touch screen there would change pointer media queries and maxTouchPoints);
      // phone pages switch to touch by emulation. Blink values: pointer fine = 4, hover = 2.
      '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2',
      '--touch-events=disabled',
    ]);
    // The first start on a busy machine reads the whole browser from the disk.
    for (let i = 0; i < 150 && this.browser.exitCode === null; i++) {
      try { await fetch(`${this.devtools}/json/version`); return; } catch { await sleep(200); }
    }
    throw new Error(`no browser on DevTools port ${this.opts.port}${this.browser.exitCode === null ? '' : `: it ended with ${this.browser.exitCode}`}`);
  }

  async shutdown() {
    this.stopMacHost();
    for (const program of this.programs.reverse()) await program.stop();
    if (this.browser) this.browser.kill();
    await sleep(500);
    try { rmSync(this.profile, { recursive: true, force: true }); } catch { /* the browser may still hold files */ }
  }

  // ---- programs of the build under test, stopped with the run ----

  // Starts one, its stderr kept for failure messages.
  start(exe, args, env = process.env) {
    const child = spawn(exe, args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let log = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { log += text; });
    child.on('error', (error) => { log += error.message; });
    const closed = new Promise((done) => child.once('close', done));
    const program = {
      get log() { return log; },
      async stop() { child.kill(); await closed; },
    };
    this.programs.push(program);
    return program;
  }

  // A server of an area's own at `url`, with its state in `stateFile`, once it answers.
  async freshServer(stateFile) {
    const port = await freePort(), url = `http://localhost:${port}`;
    const server = this.start(resolve(this.opts.serverExe), ['-listen', `127.0.0.1:${port}`, '-data', stateFile]);
    await waitFor(async () => server.log.includes('listening on') && (await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => null))?.ok, 'the fresh server');
    return { url, get log() { return server.log; }, stop: server.stop };
  }

  // A host with its state in `home`: on Windows its connection, and its desktop in this person's session.
  startHost(home) {
    const run = (...args) => this.start(resolve(this.opts.hostExe), args, { ...process.env, DESKWAY_HOME: home });
    if (process.platform !== 'win32') return run();
    const net = run('net', '--dev'), agent = run('agent', '--dev');
    return { get log() { return net.log; }, stop: () => Promise.all([agent.stop(), net.stop()]) };
  }

  // The test computer's own host, for the area that restarts it. On a Mac this run starts it; a Linux
  // computer's runs already and is found by the lock file it writes its process id to.
  startTestHost() {
    if (process.platform === 'linux') this.startHost(this.opts.hostHome);
    else this.startMacHost();
  }

  // Kills it, as a crash would.
  stopTestHost() {
    if (process.platform !== 'linux') return this.stopMacHost();
    const pid = Number(readFileSync(join(this.opts.hostHome, 'host.lock'), 'utf8'));
    if (readlinkSync(`/proc/${pid}/exe`) !== resolve(this.opts.hostExe)) throw new Error('the lock file names another program');
    process.kill(pid, 'SIGKILL');
  }

  // A Mac app gets its existing privacy grants when opened by Launch Services. The launcher
  // returns only the new instance's PID. The installed instance can keep running independently.
  startMacHost() {
    const { hostExe, hostHome, url } = this.opts;
    if (!hostExe || !hostHome || new URL(url).hostname !== 'localhost') {
      throw new Error('host-restart needs a Mac test app, --host-exe, --home, and a localhost server');
    }
    const config = JSON.parse(readFileSync(join(hostHome, 'host.json'), 'utf8'));
    if (config.server !== url || config.login_item_setup_pending || config.auto_lock) {
      throw new Error('host-restart needs a localhost test profile with login setup and auto-lock off');
    }
    const exe = resolve(hostExe);
    const app = dirname(dirname(dirname(exe)));
    if (!app.endsWith('.app') || exe !== join(app, 'Contents/MacOS', 'deskway-host')) {
      throw new Error('--host-exe must name the executable within the Mac test app');
    }
    const launcher = `
      ObjC.import('AppKit');
      function run([path, home]) {
        const workspace = $.NSWorkspace.sharedWorkspace;
        const running = ObjC.deepUnwrap(workspace.runningApplications.valueForKey('processIdentifier'));
        const config = $({ NSWorkspaceLaunchConfigurationEnvironment: { DESKWAY_HOME: home } });
        const flags = $.NSWorkspaceLaunchNewInstance | $.NSWorkspaceLaunchWithoutActivation;
        const app = workspace.launchApplicationAtURLOptionsConfigurationError($.NSURL.fileURLWithPath(path), flags, config, null);
        const pid = Number(app.processIdentifier);
        if (!pid || running.includes(pid)) throw new Error('no new test host instance');
        return pid;
      }`;
    const child = spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', launcher, app, hostHome], { encoding: 'utf8' });
    if (child.status !== 0) throw new Error(`launching the test host failed: ${child.stderr.trim()}`);
    const pid = Number(child.stdout.trim());
    if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error('invalid test host PID');
    const identity = processIdentity(pid);
    if (!identity?.endsWith(` ${exe}`)) throw new Error('the new test host exited or ran from another path');
    this.macHost = { pid, identity };
  }

  stopMacHost() {
    const host = this.macHost;
    this.macHost = null;
    if (!host || processIdentity(host.pid) !== host.identity) return;
    try { process.kill(host.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }

  // A tab of the client in this browser's profile (signed in once a device is), in `lang`.
  async newPage(lang = 'en', { url = this.opts.url, beforeNavigate } = {}) {
    const res = await fetch(`${this.devtools}/json/new?about:blank`, { method: 'PUT' });
    const target = await res.json();
    const p = await Page.open(target, this);
    p.targetId = target.id;
    this.pages.push(p);
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: startScript(lang) });
    await beforeNavigate?.(p);
    await p.send('Page.navigate', { url });
    // A tab navigated after it opened is not focused by itself, and full screen needs the focus.
    await p.send('Page.bringToFront');
    return p;
  }

  // The second tab of the first device (`h.a`), on the computer list. Made once, on first use.
  async secondPage() {
    const b = this.b ??= await this.newPage();
    // An area before left it elsewhere, and a new page starts where this browser's last one was.
    await b.until(STARTED, 'second page started');
    await b.v(`d.view() !== 'list' && d.show('list')`);
    await b.until(`!!document.querySelector('.card')`, 'second browser device card');
    return b;
  }

  // Closes it, for an area that ends the sign-in it shares: the next area to need it gets a new one.
  async dropSecondPage() {
    if (this.b) await this.closePage(this.b);
    this.b = undefined;
  }

  async closePage(p) {
    p.gone = true;
    await fetch(`${this.devtools}/json/close/${p.targetId}`);
  }

  // The browser itself, for browser contexts.
  async browserPage() {
    if (!this.root) {
      const version = await (await fetch(`${this.devtools}/json/version`)).json();
      this.root = await Page.open({ webSocketDebuggerUrl: version.webSocketDebuggerUrl }, this);
    }
    return this.root;
  }

  // A tab with its own cookies and storage, as if on another device. Not navigated yet;
  // `lang` null leaves the language to the browser's own choice; `context` is an earlier one's, for another tab beside it.
  async contextPage({ lang = 'en', context } = {}) {
    const root = await this.browserPage();
    const browserContextId = context ?? (await root.send('Target.createBrowserContext')).result.browserContextId;
    const { targetId } = (await root.send('Target.createTarget', { url: 'about:blank', browserContextId })).result;
    await sleep(300);
    const listed = await (await fetch(`${this.devtools}/json/list`)).json();
    const p = await Page.open(listed.find((x) => x.id === targetId), this);
    p.targetId = targetId;
    p.context = browserContextId;
    this.pages.push(p);
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: startScript(lang) });
    return p;
  }

  async dropContext(p) {
    p.gone = true;
    p.ws.close();
    await this.root.send('Target.disposeBrowserContext', { browserContextId: p.context });
  }

  // ---- the test computer ----

  computer(p = this.a) {
    return p.v(`d.devices().find((x) => x.id === ${lit(this.hostId)})`);
  }

  // The test host's panel pipe (dev mode names it after its config folder), used here the way
  // the person sitting at the computer uses the panel.
  panelPipe(home = this.opts.hostHome) {
    const statuses = [];
    const replies = new Map();
    let serial = 0;
    const pipe = this.hostPipe(home, 'ui', 'LocalAccess', (binary, body) => {
      // Messages to a panel are {"Status": {...}} or "Exit" (service::net::ToPanel).
      if (!binary) {
        const m = JSON.parse(body.toString('utf8'));
        if (m?.Status) statuses.push(m.Status);
        if (m?.TerminalControl) {
          const { id, reply } = m.TerminalControl;
          replies.set(id, reply === null ? null : JSON.parse(reply));
        }
      }
    });
    const send = (obj) => pipe.send(JSON.stringify(obj));
    return {
      statuses, send, get error() { return pipe.error; }, close: pipe.close,
      async terminalControl(request) {
        const id = ++serial;
        send({ TerminalControl: { generation: 1, id, request } });
        await waitFor(() => replies.has(id), `panel reply to ${request.t}`);
        const reply = replies.get(id);
        replies.delete(id);
        return reply;
      },
    };
  }

  terminalPipe(home) {
    const channel = { readyState: 'connecting' };
    const pipe = this.hostPipe(home, 'terminal', 'Open', (binary, body) => {
      const data = binary ? new Uint8Array(body).buffer : body.toString('utf8');
      channel.onmessage?.({ data });
    }, () => {
      channel.readyState = 'open';
      channel.onopen?.();
    }, () => {
      channel.readyState = 'closed';
      channel.onclose?.();
    });
    channel.send = pipe.send;
    channel.close = pipe.close;
    return channel;
  }

  hostPipe(home, name, first, receive, connected, closed) {
    const hash = createHash('sha256').update(home).digest('hex').slice(0, 8);
    const sock = pipeConnect(`\\\\.\\pipe\\deskway-${name}-dev-${hash}`);
    let error = null;
    let buf = Buffer.alloc(0);
    sock.on('error', (err) => { error = err; });
    sock.on('close', () => closed?.());
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32LE(0)) {
        const len = buf.readUInt32LE(0);
        receive(buf[4] === 1, buf.subarray(5, 5 + len));
        buf = buf.subarray(5 + len);
      }
    });
    const send = (data) => {
      const body = Buffer.from(data);
      const head = Buffer.alloc(5);
      head.writeUInt32LE(body.length, 0);
      head[4] = typeof data === 'string' ? 0 : 1;
      sock.write(Buffer.concat([head, body]));
    };
    send(JSON.stringify(first));
    sock.on('connect', () => connected?.());
    return { send, get error() { return error; }, close: () => sock.destroy() };
  }

  // ---- the server ----

  // Stops the server listening on this run's URL (only that one: other runs may be going) and
  // starts it again from --server-exe with --server-state. The new one is stopped at the end.
  async restartServer() {
    const port = new URL(this.opts.url).port;
    if (process.platform === 'win32') {
      const listening = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).stdout
        .split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f[3] === 'LISTENING' && f[1].endsWith(`:${port}`)).map((f) => f[4]);
      for (const pid of new Set(listening)) spawnSync('taskkill', ['/F', '/PID', pid], { windowsHide: true });
    } else {
      const listening = spawnSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
      for (const pid of new Set(listening)) process.kill(Number(pid), 'SIGKILL');
    }
    await sleep(500);
    this.start(this.opts.serverExe, ['-listen', `127.0.0.1:${port}`, '-data', this.opts.serverState]);
  }

  // ---- sessions ----

  // Ends every session open on this run's pages; with `watcher`, waits until the computer is
  // free as the server tells it: a desktop left holds its seat for 30 s.
  async freeComputer(watcher) {
    for (const p of this.pages.filter((x) => !x.gone)) await p.v('s && s.leave()').catch(() => {});
    if (watcher) await watcher.until(`d.devices()[0] && !d.devices()[0].controller`, 'the computer is free', 35000);
  }

  // A session on `p`, connected and with a picture: the one open, or a new one taking over.
  async sessionOn(p) {
    // In front, as a person would have it: background tabs run their timers and animations late.
    await p.send('Page.bringToFront');
    if (await p.v(`!!s && s.info().connection === 'connected'`)) return;
    for (const o of this.pages.filter((x) => !x.gone && x !== p)) await o.v('s && s.leave()').catch(() => {});
    await p.until(STARTED, 'computers listed');
    await p.v(`d.open(d.devices()[0].id)`);
    await p.until(`!!s && s.info().connection === 'connected' && s.info().w > 0 && s.info().input === 'open'`, 'session up', 30000);
  }
}
