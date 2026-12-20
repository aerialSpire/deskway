import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, hover } from '../browser-input.mjs';
import { capture, controlsOf, launch } from './harness.mjs';
import { lit, q, words } from '../e2e/harness.mjs';
import { PROTOCOL_VERSION } from '../../web/static/js/core/proto.js';

const origin = process.env.DESKWAY_PWA_FIXTURE;
const signIn = '!!document.querySelector("form.login button[type=submit]:enabled")';
const ready = '!!navigator.serviceWorker.controller && caches.keys().then(async (keys) => ' +
  '(await caches.open(keys.find((key) => key.startsWith("deskway-client-")))).match("/.deskway/active")).then(Boolean)';
const build = (version) => `document.querySelector('script[src$="/js/client.js"]').src.includes(${lit('/v/' + version + '/')})`;
const setBuild = async (index, fail = 0, file = 'js/main.js') => (await fetch(new URL(
  '/fixture/state?' + new URLSearchParams({ build: index, fail, file }), origin), { method: 'POST' })).json();
const state = async () => (await fetch(new URL('/fixture/state', origin))).json();

test('a first load downloads the Go graph, then opens from the complete cache, online or offline', { skip: !origin }, async (t) => {
  const { page } = await launch(t);
  const { version } = await setBuild(0);
  await page.send('Network.enable');
  await page.send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' },
  ] });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('deskway.lang', ${lit('zh-Hant')});` });
  await page.send('Page.navigate', { url: origin });
  await page.until(`document.querySelector('#client-progress[open] #client-progress-title')?.textContent === ${lit(words('boot.gettingReady', {}, { lang: 'zh-Hant' }))}`,
    'boot progress in Traditional Chinese');
  const visual = await page.eval(`(() => {
    const progress = document.querySelector('#client-progress');
    const bar = progress.querySelector('progress');
    return [document.documentElement.dataset.theme, innerHeight > innerWidth,
      bar.value >= 0 && bar.value < 100, progress.getAnimations({ subtree: true }).length,
      progress.querySelector('img').src.startsWith('data:image/svg+xml')];
  })()`);
  assert.deepEqual(visual, ['dark', true, true, 0, true]);
  await page.until(signIn, 'sign-in works');
  assert.equal(await page.eval("document.querySelector('#client-progress').open"), false);
  await page.until(ready, 'the complete version is active');
  const root = '/v/' + version + '/';
  const graph = await page.eval(`fetch(${lit(root + 'client-build.json')}).then(r => r.json())`);
  const expected = new Set([root + 'client-build.json', ...Object.keys({
    ...graph.first, ...graph.later, ...Object.assign({}, ...Object.values(graph.texts)),
  }).map((name) => root + name)]);
  // Chrome also requests the page favicon itself, independently of the download graph.
  const favicon = await page.eval(`new URL(document.querySelector('link[rel=icon]').href).pathname`);
  const received = (await state()).paths.filter((path) => path !== favicon || expected.has(favicon));
  assert.deepEqual(new Set(received), expected);
  assert.equal(received.length, expected.size, 'each versioned file is requested once');

  await setBuild(0);
  const firstVisit = await page.eval('performance.timeOrigin');
  const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const request = window.fetch;
    window.fetch = async (...args) => {
      if (args[0] === '/api/me') await new Promise(resolve => { window.resumeSession = resolve; });
      return request(...args);
    };
  }` });
  await page.eval('location.reload()');
  await page.until(`performance.timeOrigin !== ${firstVisit} && !!window.resumeSession`, 'cached session check');
  assert.ok(await page.eval(`(() => {
    const mark = document.querySelector('#app > .spinner');
    const rect = mark.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(mark, '::before').content !== 'none'
      && Math.abs(rect.x + rect.width / 2 - innerWidth / 2) < 1
      && Math.abs(rect.y + rect.height / 2 - innerHeight / 2) < 1;
  })()`), 'the shared spinner is centered while the session is pending');
  await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await page.eval('resumeSession()');
  await page.until(signIn, 'cached sign-in works');
  assert.equal(await page.eval("!!document.querySelector('#app > .spinner')"), false);
  assert.deepEqual((await state()).paths ?? [], []);
  assert.equal(await page.eval("document.querySelector('#client-progress').open"), false);

  await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page.eval('location.reload()');
  await page.until(`document.querySelector('[data-page=unreachable] .empty h2')?.textContent === ${lit(words('unreach.title', {}, { lang: 'zh-Hant' }))}`, 'offline screen from the kept version');
  assert.equal(await page.eval(build(version)), true);
  assert.deepEqual((await state()).paths ?? [], []);
});

test('a failed file is tried three times and Retry resumes the download', { skip: !origin }, async (t) => {
  const { page } = await launch(t);
  const { version } = await setBuild(0, 3);
  await page.send('Page.bringToFront');
  await page.metrics(960, 540, false);
  await page.send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' },
  ] });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('deskway.lang', ${lit('en')});` });
  await page.send('Page.navigate', { url: origin });
  await page.until(`document.querySelector('#client-progress[open] #client-progress-title')?.textContent === ${q('boot.downloadFailed')}`,
    'the download reports a failure');
  assert.equal((await state()).paths.filter((path) => path === '/v/' + version + '/js/main.js').length, 3);
  assert.deepEqual(await page.eval(`[document.documentElement.dataset.theme, innerWidth > innerHeight,
    document.querySelector('#client-progress button:not([hidden])')?.textContent]`), ['light', true, words('common.retry')]);
  await capture(page, 'download-failed');
  await controlsOf(page)('#client-progress button');
  await page.until(signIn, 'Retry opens sign-in');
  assert.equal((await state()).paths.filter((path) => path === '/v/' + version + '/js/main.js').length, 4);
});

test('Retry is available when the loader itself fails', { skip: !origin }, async (t) => {
  const { page } = await launch(t);
  const { version } = await setBuild(0, 3, 'js/client.js');
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('deskway.lang', ${lit('en')});` });
  await page.send('Page.navigate', { url: origin });
  await page.until(`document.querySelector('#client-progress[open] #client-progress-title')?.textContent === ${q('boot.downloadFailed')}`,
    'the loader reports a failure');
  assert.equal((await state()).paths.filter((path) => path === '/v/' + version + '/js/client.js').length, 3);
  assert.equal(await page.eval("document.querySelector('#client-progress button:not([hidden])').textContent"), words('common.retry'));
  await controlsOf(page)('#client-progress button');
  await page.until(signIn, 'Retry opens sign-in');
});

for (const file of ['client-build.json', 'js/main.js']) {
  test('a server upgrade during ' + file + ' starts the new build without Retry', { skip: !origin }, async t => {
    const { page } = await launch(t);
    const next = await setBuild(1);
    const old = await setBuild(0);
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
      const request = window.fetch;
      window.fetch = async (url, options) => {
        if (url === ${lit('/v/' + old.version + '/' + file)}) {
          await request('/fixture/state?build=1', { method: 'POST' });
        }
        return request(url, options);
      };
      new MutationObserver(() => {
        if (document.querySelector('#client-progress[open] button:not([hidden])')) sessionStorage.failure = 'shown';
      }).observe(document, { subtree: true, attributes: true });
    }` });
    await page.send('Page.navigate', { url: origin });
    await page.until(`${signIn} && ${build(next.version)}`, 'new version started');
    assert.equal(await page.eval('!!sessionStorage.failure'), false);
  });
}

for (const lang of ['en', 'zh-Hans', 'zh-Hant']) test('startup errors are distinct and Retry discovers a newer build in ' + lang, { skip: !origin }, async t => {
  const source = lang === 'en' ? "export const firstScreen = Promise.reject(Error('startup'))" : "throw Error('import')";
  const { page } = await launch(t);
  const old = await setBuild(0);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    localStorage.setItem('deskway.lang', ${lit(lang)});
    const request = window.fetch;
    window.fetch = (url, options) => url === ${lit('/v/' + old.version + '/js/main.js')}
      ? Promise.resolve(new Response(${lit(source)}, { headers: { 'Content-Type': 'text/javascript' } }))
      : request(url, options);
  }` });
  await page.send('Page.navigate', { url: origin });
  await page.until(`document.querySelector('#client-progress[open] #client-progress-title')?.textContent === ${lit(words('boot.startFailed', {}, { lang }))}`, 'startup failure');
  await capture(page, 'startup-failed-' + lang);
  const next = await setBuild(1);
  await controlsOf(page)('#client-progress button');
  await page.until(`${signIn} && ${build(next.version)}`, 'Retry starts the latest version');
});

test('a build from signaling is staged, reload keeps the page, and a newer protocol updates by itself', { skip: !origin }, async (t) => {
  const { page } = await launch(t);
  const first = await setBuild(0);
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem('deskway.test', '1'); localStorage.setItem('deskway.lang', 'en');`,
  });
  await page.send('Page.navigate', { url: origin });
  await page.until(signIn, 'sign-in');
  await page.until(ready, 'the first version is kept');
  await page.eval(`(async () => {
    const binding = await fetch('/fixture/sign-in').then((res) => res.json());
    const { loginKeys } = await import(${lit('/v/' + first.version + '/js/core/login-keys.js')});
    const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    await loginKeys().save(binding, { hostRoot: key, aiRoot: key });
    location.reload();
  })()`);
  await page.until("!!document.querySelector('[data-page=list]')", 'signed in');
  await page.eval(`document.querySelector('.app-bar-account').click();
    [...document.querySelectorAll('.app-bar-account + .menu:popover-open .menu-item-label')].find((label) => label.textContent === ${q('account.title')}).click();`);
  await page.until("!!document.querySelector('[data-page=account]')", 'Account');
  const latest = await setBuild(1);
  const hello = (version, protocol) => `d.serverSays({ type: 'hello', version: ${protocol}, caps: [], build: ${lit(version)} })`;
  await page.eval(`(async () => {
    window.fixtureSession = await import(${lit('/v/' + first.version + '/js/frames/app/state.js')});
    fixtureSession.setLiveDesktop({});
    const input = document.createElement('textarea');
    input.id = 'fixture-typing';
    document.body.append(input);
    input.focus();
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  })()`);
  await page.v(hello(latest.version, PROTOCOL_VERSION));
  await page.until(`caches.open(${lit('deskway-client-' + latest.version)}).then(c => c.match('/.deskway/complete')).then(Boolean)`, 'the update is complete');
  assert.equal(await page.eval("document.querySelector('#client-note').hidden"), true);
  assert.equal(await page.eval(build(first.version)), true);
  await page.eval("document.querySelector('#fixture-typing').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))");
  assert.equal(await page.eval("document.querySelector('#client-note').hidden"), true);
  await page.eval('fixtureSession.setLiveDesktop(null)');
  await page.until(`document.querySelector('#client-note:not([hidden]) button')?.textContent === ${q('update.now')}`, 'Update now');
  const update = '#client-note button';
  const point = await hover(page, update);
  assert.deepEqual(await page.eval(`(() => {
    const note = document.querySelector('#client-note');
    const button = note.querySelector('button');
    const ctx = document.createElement('canvas').getContext('2d');
    const alpha = el => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = getComputedStyle(el).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    };
    return [button.matches(':hover'), alpha(note), alpha(button)];
  })()`), [true, 255, 255]);
  await click(page, point);
  await page.until(`${build(latest.version)} && !!document.querySelector('[data-page=account]')`, 'the update kept Account open');

  const forced = await setBuild(2);
  await page.v(hello(forced.version, PROTOCOL_VERSION + 1));
  await page.until(`document.querySelector('#client-progress[open] #client-progress-title')?.textContent === ${q('boot.updating')}`, 'forced update shows progress');
  await page.until(`${build(forced.version)} && !!document.querySelector('[data-page=account]')`, 'the newer protocol reloads the same page');
  await page.until(`caches.keys().then(keys => keys.filter(key => key.startsWith('deskway-client-')).join(',') === ${lit('deskway-client-' + forced.version)})`,
    'the worker retires the unused versions');
});
