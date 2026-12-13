import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, keyboardOf, touchDrag } from '../browser-input.mjs';
import { centre, LANGS, lit, tap, WEB_TEXTS } from '../e2e/harness.mjs';
import { workspaceModes, controlsOf, capture, settle, clickSteady, emulateTitleBar, insets, launch } from './harness.mjs';

test('AI sign-in depends on the server answer after copying', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, press, lang, mode }) => {
    await page.eval(`(async () => {
      const { registerPage, setView } = await import('/js/frames/app/state.js');
      const { renderAiClient, closeAiClient } = await import('/js/pages/ai-client.js');
      registerPage('aiclient', renderAiClient, closeAiClient);
      const original = window.fetch;
      window.fetch = async (path, options) => {
        if (path === '/api/ai/clients') return Response.json([{ os: 'windows', arch: 'x64', file: 'demo', sha256: '123' }]);
        if (path !== '/api/ai/window') return original(path, options);
        if (options.method === 'GET') return Response.json({ until: 0 });
        if (answer === 'network') throw new TypeError('offline');
        if (answer === 'refused') return new Response(null, { status: 503 });
        return Response.json({ until: Math.floor(Date.now() / 1000) + (answer === 'open' ? 600 : -1) });
      };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } });
      setView('aiclient');
    })()`);
    const copy = '[data-ai-mode=local] .primary:enabled';
    const alert = '.ai-prompt [role=alert]';
    await page.until(`!!document.querySelector('${copy}')`, 'prompt ready');
    const ended = `document.querySelector('.ai-steps').innerText.includes(${lit(WEB_TEXTS[lang]['aiclient.ended'])})`;
    const failure = `document.querySelector('${alert}')?.textContent === ${lit(WEB_TEXTS[lang]['aiclient.windowFailed'])}`;
    for (const [answer, expected] of [['refused', failure], ['expired', ended], ['network', failure], ['open', "!!document.querySelector('.ai-left')"]]) {
      await page.eval(`window.answer = '${answer}'; document.querySelector('${copy}').scrollIntoView({ block: 'center' })`);
      await press(copy);
      await page.until(expected, answer, 3000);
      assert.equal(await page.eval(ended), answer === 'expired');
      assert.equal(await page.eval(`!!document.querySelector('${alert}')`), expected === failure);
      assert.equal(await page.eval("document.querySelector('.ai-prompt-bar .primary').innerText"), WEB_TEXTS[lang]['aiclient.copied']);
      if (answer === 'refused') {
        await page.eval(`document.querySelector('${alert}').scrollIntoView({ block: 'center' })`);
        await settle(page);
        await capture(page, 'window-' + mode);
      }
    }
  }, { home: true, languages: LANGS }));

test('browser refusals explain the failure instead of announcing success', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  for (const portrait of [false, true]) for (const overlay of [false, true]) for (const theme of ['light', 'dark']) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(portrait ? 390 : 1280, 844, portrait, 1);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await loadControllerWindows();
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    await page.eval(`(async () => {
      (await import('/js/ui/focus.js')).installFocusRule();
      const { Pointer } = await import('/js/tools/desktop/pointer.js');
      const { DesktopBar } = await import('/js/tools/desktop/bar.js');
      const { t } = await import('/js/core/i18n.js');
      const stage = window.stage = document.createElement('div');
      const surface = document.createElement('div');
      window.notes = [];
      const refuse = async () => { throw new Error('refused'); };
      stage.requestFullscreen = refuse;
      const pointer = window.pointer = new Pointer({ stage: surface, toolbar: { hide() {} }, note: text => notes.push(text) });
      pointer.bind(() => {});
      surface.requestPointerLock = refuse;
      const bar = window.bar = new DesktopBar({ root: stage, screen: () => stage, stage, changed() {} });
      bar.use({ buttons: { pointer: pointer.lockBtn } });
      pointer.lockBtn.hidden = false;
      stage.append(pointer.lockBtn, bar.full, bar.strip);
      document.querySelector('#app').replaceChildren(stage);
      window.refused = () => [bar.isFull, stage.hasAttribute('data-full'), !!bar.floating,
        bar.full.ariaPressed, bar.full.ariaLabel === t('tb.full'), document.querySelector('#dialog-root').parentNode === document.body];
      window.eventLock = fallback => {
        window.calls = 0;
        surface.requestPointerLock = options => {
          calls++;
          if (fallback && options) return refuse();
          requestAnimationFrame(() => {
            if (fallback) Object.defineProperty(document, 'pointerLockElement', { value: surface });
            document.dispatchEvent(new Event(fallback ? 'pointerlockchange' : 'pointerlockerror'));
          });
        };
      };
      window.feedback = key => document.querySelector('.toast')?.textContent === t(key);
    })()`);
    const mode = [portrait ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-');
    const expect = async (target, key) => {
      await clickSteady(page, target, portrait ? tap : click);
      await page.until("feedback('" + key + "')", key, 3000);
      await settle(page);
      assert.ok(await page.eval("feedback('" + key + "')"));
    };
    await expect('pointer.lockBtn', 'tb.pointerFailed');
    await expect('bar.full', 'tb.fullFailed');
    const normal = [false, false, false, 'false', true, true];
    assert.deepEqual(await page.eval('refused()'), normal);
    await capture(page, 'failure-' + mode);
    await page.eval('stage.requestFullscreen = undefined');
    await expect('bar.full', 'tb.saidFull');
    assert.equal(await page.eval('bar.isFull'), true);
    await expect('bar.full', 'tb.saidUnfull');
    assert.deepEqual(await page.eval('refused()'), normal);
    await page.eval('eventLock(false)');
    await expect('pointer.lockBtn', 'tb.pointerFailed');
    assert.equal(await page.eval('calls'), 1);
    await page.eval('eventLock(true)');
    await expect('pointer.lockBtn', 'session.pointerLocked');
    assert.deepEqual(await page.eval('[calls, pointer.locked, notes]'), [2, true, []]);
    await capture(page, 'locked-' + mode);
    const begin = () => page.eval(`import('/js/tools/desktop/screenshot.js').then(({ screenshot }) => {
      const frame = Object.assign(document.createElement('canvas'), { width: 480, height: 320 });
      frame.style.width = '240px';
      const ctx = frame.getContext('2d');
      for (const [color, x, y] of [['red', 120, 80], ['lime', 240, 80], ['blue', 120, 160], ['yellow', 240, 160]]) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 120, 80);
      }
      ctx.fillStyle = 'white';
      ctx.fillRect(230, 150, 20, 20);
      window.sent = null;
      screenshot('Send a screenshot to Build', () => frame, async blob => {
        const result = await createImageBitmap(blob);
        const out = new OffscreenCanvas(result.width, result.height).getContext('2d');
        out.drawImage(result, 0, 0);
        window.sent = [result.width, result.height, ...[[0, 0], [239, 0], [0, 159], [239, 159], [120, 80]]
          .map(([x, y]) => [...out.getImageData(x, y, 1, 1).data])];
      });
    })`);
    await begin();
    const press = controlsOf(page, portrait);
    const confirm = '.overlay:not(.dialog-leaving) .dialog-actions .primary';
    await press(confirm);
    await page.until("!!document.querySelector('.shot-preview')", 'crop preview');
    await settle(page);
    const [x, y] = await centre(page, '.shot-preview canvas');
    const direction = overlay ? -1 : 1;
    await touchDrag(page, [x - direction * 60, y - direction * 40], [x + direction * 60, y + direction * 40]);
    await page.until("!!document.querySelector('.dialog:has(.shot-preview) .primary:enabled')", 'selection complete');
    assert.equal(await page.eval('sent'), null);
    await capture(page, 'crop-' + mode);
    await press(confirm);
    await page.until('!!sent', 'confirmed crop');
    assert.deepEqual(await page.eval('sent'), [240, 160, [255, 0, 0, 255], [0, 255, 0, 255],
      [0, 0, 255, 255], [255, 255, 0, 255], [255, 255, 255, 255]]);
    const keyboard = keyboardOf(page);
    const { key } = keyboard;
    await begin();
    await key('Enter');
    assert.ok(await page.eval("document.activeElement.matches('.dialog') && !document.querySelector('.shot-preview')"));
    await key('Tab');
    assert.ok(await page.eval("document.activeElement.matches('.dialog-actions button:first-child')"));
    await key('Enter');
    await page.until("!document.querySelector('.overlay:not(.dialog-leaving)')", 'keyboard cancel', 3000);
    assert.equal(await page.eval('sent'), null);
    for (const cancel of [true, false]) {
      await begin();
      await key('Tab');
      await key('Tab');
      assert.ok(await page.eval("document.activeElement.matches('.primary')"));
      await key(cancel ? 'Enter' : 'Space');
      await page.until("!!document.querySelector('.shot-preview')", 'keyboard capture');
      await key('Tab');
      assert.equal(await page.eval("document.activeElement.matches('.shot-preview canvas')"), true);
      await keyboard.press('ShiftLeft', true);
      await key('ArrowLeft');
      await key('ArrowUp');
      await keyboard.press('ShiftLeft', false);
      await key('ArrowRight');
      assert.ok(await page.eval("document.querySelector('.shot-preview + output').value.includes('479 × 319')"));
      await key('Tab');
      if (!cancel) await key('Tab');
      await key('Space');
      await page.until("!document.querySelector('.shot-preview')", 'keyboard answer');
      if (cancel) assert.equal(await page.eval('sent'), null);
      else {
        await page.until('!!sent', 'keyboard send');
        assert.deepEqual(await page.eval('sent.slice(0, 2)'), [479, 319]);
      }
    }
    // Only the output canvas fails, after a valid capture and selection.
    await begin();
    await press(confirm);
    await page.until("!!document.querySelector('.shot-preview')", 'second preview');
    await settle(page);
    const [cx, cy] = await centre(page, '.shot-preview canvas');
    await touchDrag(page, [cx - 50, cy - 30], [cx + 50, cy + 30]);
    await page.until("!!document.querySelector('.dialog:has(.shot-preview) .primary:enabled')", 'send enabled');
    await page.eval('HTMLCanvasElement.prototype.getContext = () => null');
    await press(confirm);
    await settle(page);
    assert.equal(await page.eval('sent'), null);
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      document.querySelector('.toast')?.textContent === t('tb.noPicture'))`));
    assert.deepEqual(page.errors, []);
    await capture(page, 'crop-failed-' + mode);
    await clear();
  }
});

for (const [action, message] of [
  ['install', 'menu.installFailed'], ['language', 'boot.downloadFailed'], ['places', 'files.error.io'], ['keyboard', 'tb.keysFailed'],
]) test('refusal reports one explanation for ' + action, async t => {
  const { page, loadControllerWindows, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 844);
  const press = controlsOf(page);
  const choose = async key => {
    const item = `[...document.querySelectorAll('.menu:not([hidden]) .menu-item')].find(b => b.textContent === translate('${key}'))`;
    await page.eval(item + ".scrollIntoView({ block: 'nearest' })");
    await clickSteady(page, item);
  };
  if (action === 'places') await loadTerminalTool();
  else await loadControllerWindows();
  await page.eval("import('/js/core/i18n.js').then(({t}) => { window.translate = t; window.attempts = 0; })");
  if (action === 'install') {
    await page.eval(`import('/js/core/pwa.js').then(m => {
      m.startPwa(() => {});
      dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => { attempts++; throw Error(); } }));
    })`);
    await press('.app-bar-account');
    await choose('menu.install');
  } else if (action === 'language') {
    await page.eval(`import('/js/core/i18n.js').then(async m => {
      await m.setLanguage('zh-Hant', { save: true });
      (await import('/js/frames/app/frame.js')).frameBar().relabel();
    })`);
    await page.eval(`const request = fetch;
      window.fetch = (url, ...args) => {
        if (String(url).endsWith('/zh-Hans.json')) { attempts++; return Promise.reject(Error()); }
        return request(url, ...args);
      }`);
    await press('.app-bar-language');
    await press('.menu:popover-open [lang=zh-Hans]');
  } else if (action === 'places') {
    await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({type:'open', tool:'files', computer:'first', at:[btoa('projects')]}))");
    await page.until("!!document.querySelector('.view-card .files-row')", 'folder');
    await page.eval(`import('/js/session/file-manager.js').then(({FileManager}) => {
      const request = FileManager.prototype.request;
      FileManager.prototype.request = function(kind, ...args) {
        if (kind === 'places') { attempts++; return Promise.reject(Error()); }
        return request.call(this, kind, ...args);
      };
    })`);
    await press('.view-card .files-row .dropdown button');
    await choose('files.copyTo');
  } else {
    await page.eval(`import('/js/tools/desktop/bar.js').then(({DesktopBar}) => {
      const stage = document.createElement('div');
      stage.requestFullscreen = async () => Object.defineProperty(document, 'fullscreenElement', { value: stage });
      Object.defineProperty(navigator, 'keyboard', { value: { lock: async () => { attempts++; throw Error(); } } });
      const bar = window.bar = new DesktopBar({ root: stage, screen: () => stage, stage, changed() {} });
      bar.use({ buttons: {} });
      stage.append(bar.full, bar.strip);
      document.querySelector('#app').replaceChildren(stage);
    })`);
    await clickSteady(page, 'bar.full');
  }
  await page.until('attempts === 1', action + ' refused', 3000);
  await settle(page);
  await capture(page, 'refused-' + action);
  if (action === 'language') assert.deepEqual(await page.eval("[document.documentElement.lang, localStorage.getItem('deskway.lang')]"),
    ['zh-Hant', 'zh-Hant']);
  assert.ok(await page.eval(`document.querySelectorAll('.toast').length === 1 &&
    document.querySelector('.toast').innerText === translate('${message}')`), message);
});
