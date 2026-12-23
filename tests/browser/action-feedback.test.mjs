import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click } from '../browser-input.mjs';
import { LANGS, lit, tap, WEB_TEXTS } from '../e2e/harness.mjs';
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
    for (const [answer, expected] of [['refused', failure], ['expired', ended], ['network', failure], ['open', "!!document.querySelector('.ai-wait .wait-label')"]]) {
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
    await loadControllerWindows({ portrait });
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
      stage.style.position = 'relative';
      const bar = window.bar = new DesktopBar({ screen: () => stage, stage });
      bar.use({ buttons: {}, keys: [] });
      pointer.lockBtn.hidden = false;
      stage.append(bar.el, pointer.lockBtn);
      pointer.lockBtn.style.marginTop = '60px';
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
    await clickSteady(page, 'bar.full', portrait ? tap : click);
    await page.until('bar.isFull', 'entered full screen');
    assert.ok(await page.eval("feedback('tb.fullFailed')"), 'success does not overwrite an error');
    assert.equal(await page.eval('bar.isFull'), true);
    await clickSteady(page, 'bar.full', portrait ? tap : click);
    await page.until('!bar.isFull', 'left full screen');
    assert.deepEqual(await page.eval('refused()'), normal);
    await page.eval('eventLock(false)');
    await expect('pointer.lockBtn', 'tb.pointerFailed');
    assert.equal(await page.eval('calls'), 1);
    await page.until("!document.querySelector('.toast')", 'error expired', 6000);
    await page.eval('eventLock(true)');
    await expect('pointer.lockBtn', 'session.pointerLocked');
    assert.deepEqual(await page.eval('[calls, pointer.locked, notes]'), [2, true, []]);
    await capture(page, 'locked-' + mode);
    assert.deepEqual(page.errors, []);
    await clear();
  }
});

for (const [action, message] of [
  ['install', 'menu.installFailed'], ['language', 'lang.loadFailed'], ['places', 'files.error.io'], ['keyboard', 'tb.keysFailed'],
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
      stage.style.position = 'relative';
      const bar = window.bar = new DesktopBar({ screen: () => stage, stage });
      bar.use({ buttons: {}, keys: [] });
      stage.append(bar.el);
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

test('server recovery stays in the bar and toast feedback follows the terminal above the keypad', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool();
  await settle(page);
  await page.eval(`(async () => {
    const { state } = await import('/js/frames/app/state.js');
    const { frameBar } = await import('/js/frames/app/frame.js');
    window.serverDown = down => { state.socketDown = down; frameBar().relabel(); };
    window.say = (await import('/js/ui/toast.js')).toast;
    serverDown(true);
  })()`);
  assert.ok(await page.eval("!!document.querySelector('.server-status')?.offsetWidth && !document.querySelector('.toast')"));
  await page.eval(`serverDown(false); say('Failed'); say('Failed'); say('Done', 1500)`);
  assert.ok(await page.eval(`!document.querySelector('.server-status') && document.querySelectorAll('.toast').length === 1 &&
    document.querySelector('.toast').textContent === 'Failed'`));
  assert.ok(await page.eval(`(() => {
    const r = document.querySelector('.toast').getBoundingClientRect();
    const area = document.querySelector('#pane-area').getBoundingClientRect();
    return Math.abs(r.left + r.right - area.left - area.right) < 3 && r.top > innerHeight / 2;
  })()`));
  await page.eval(`Object.assign(document.body.appendChild(document.createElement('div')), {
    className: 'keypad', style: 'position:fixed;display:block;inset:auto 0 0;height:160px'
  }); true`);
  await page.until("document.querySelector('.toast')?.getBoundingClientRect().bottom < innerHeight - 160", 'toast clears keypad');
});
