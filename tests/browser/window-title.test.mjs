import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { activate, capture, emulateTitleBar, insets, launch } from './harness.mjs';

const widths = [1280, 760, 420];
const ai = ['Claude', 'Codex', 'Cursor', 'Assistant'].map((name, i) => ({ name, since: i + 1 }));
const waitForLayout = (page) => page.eval('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))');
const selectOverlay = (page, enabled) => page.eval(`testOverlay.matches = ${lit(enabled)}; testOverlay.dispatchEvent(new Event('change'))`);

async function rowsFit(page, selector, { left = 0, right = 232, height = 32 } = {}) {
  const report = await page.eval(`(async () => {
    const shown = (node) => node.getClientRects().length > 0;
    const measure = () => [...document.querySelectorAll(${lit(selector)})].filter(shown).map((row, i) => {
      const items = [...row.children].flatMap(el => getComputedStyle(el).display === 'contents' ? [...el.children] : [el]).filter(shown);
      const rects = items.map(el => el.getBoundingClientRect()).sort((a,b) => a.left - b.left);
      const first = rects[0], last = rects.at(-1);
      const drag = row.querySelector('.caption-space');
      const controls = [...row.querySelectorAll('button')].filter(shown);
      const region = (el) => getComputedStyle(el).getPropertyValue('-webkit-app-region');
      return {
        overlap: rects.some((box, j) => j > 0 && rects[j-1].right > box.left + 0.5),
        system: i === 0 && (first.left < ${lit(left)} || last.right > innerWidth - ${lit(right)} ||
          controls.some(el => Math.abs(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - ${lit(height / 2)}) > 1)),
        drag: region(drag) === 'drag' && drag.getBoundingClientRect().width >= 40,
        controls: controls.every(el => region(el) === 'no-drag'),
        boxes: items.map(el => [el.className, el.getBoundingClientRect().left, el.getBoundingClientRect().right,
          el.getBoundingClientRect().top, el.getBoundingClientRect().height]),
      };
    });
    // The metrics override and the resize observer may be applied in different frames.
    for (const until = performance.now() + 2000; performance.now() < until;) {
      const rows = measure();
      if (rows.length && rows.every(row => !row.overlap && !row.system && row.drag && row.controls)) return rows;
      await new Promise(requestAnimationFrame);
    }
    return measure();
  })()`);
  assert.ok(report.length, selector);
  for (const { boxes, ...row } of report) assert.deepEqual(row, { overlap: false, system: false, drag: true, controls: true },
    `${selector} ${JSON.stringify(boxes)}`);
  return report.length;
}

async function openSession(page) {
  await page.eval(`fixture.preparePanel({ view: 'desktop' })`);
  await page.until("fixture.launchSession?.connected && fixture.launchSession?.caps?.has('workspace')", 'connected desktop');
  await page.eval(`(() => {
    const s = fixture.launchSession;
    s.toolbar.route('direct', true, 12);
    s.toolbar.showAi({ ...s.device, ai: { sessions: ${lit(ai)} } });
    s.desktop.sound.button.hidden = false;
    const badge = document.createElement('span');
    badge.className = 'tool-badge';
    badge.textContent = '2';
    s.clip.ui.button.append(badge);
    window.titleTools = s.toolbar.tools;
  })()`);
}

async function toolReachability(page) {
  const result = await page.eval(`(() => {
    const toolbar = fixture.launchSession.toolbar;
    const entries = [...toolbar.overflow.el.querySelectorAll('.menu:not([hidden]) [data-tool-action]')].map(el => el.dataset.toolAction);
    return Object.entries(titleTools).filter(([name, button]) => button && !button.hidden).map(([name, button]) =>
      [name, Number(button.getClientRects().length > 0) + Number(entries.includes(name))]);
  })()`);
  assert.ok(result.length >= 8);
  for (const [name, paths] of result) assert.equal(paths, 1, name);
}

for (const lang of LANGS) {
  test(`installed titles fit and keep actions reachable in ${lang}`, { timeout: 90000 }, async (t) => {
    const { page, load } = await launch(t);
    await emulateTitleBar(page, { overlay: true });
    await page.metrics(1280, 850);
    await load({ lang, touch: false });
    await insets(page, { right: 232, height: 32 });
    await page.eval(`fixture.showDevices(${lit([{ id: 'desk', name: 'Studio workstation', online: true }])})`);
    for (const theme of ['light', 'dark']) {
      await page.eval(`import('/js/appearance.js').then(({ browserAppearance }) => browserAppearance().set(${lit(theme)}))`);
      for (const width of widths) {
        await page.metrics(width, 850);
        await waitForLayout(page);
        assert.equal(await rowsFit(page, '.topbar .title-row'), 1, `${theme} ${width}`);
        assert.equal(await page.eval("document.querySelectorAll('[data-page=list] h1').length"), 1);
        const account = await page.eval("document.querySelector('.name-btn').getBoundingClientRect().width");
        assert.ok(account > 0);
        if (width === 420) {
          await activate(page, '.name-btn');
          const items = await page.eval("[...document.querySelectorAll('.topbar .menu:not([hidden]) .menu-item')].map(el => el.textContent.trim())");
          for (const key of ['lang.label', 'appearance.label', 'scanOpen.title']) assert.ok(items.includes(WEB_TEXTS[lang][key]), key);
          await activate(page, '.name-btn');
        }
        if (theme === 'light') await capture(page, `window-title-computers-${lang}-${width}`);
      }
    }
    await page.metrics(1280, 850);
    await page.eval(`(async () => {
      const { state } = await import('/js/state.js');
      const { renderDetail } = await import('/js/views/detail.js');
      state.deviceId = 'desk';
      renderDetail();
    })()`);
    await waitForLayout(page);
    await rowsFit(page, '.topbar .title-row');
    await capture(page, `window-title-detail-${lang}`);
    assert.equal(await page.eval("document.querySelector('.caption-back').textContent.trim()"), WEB_TEXTS[lang]['nav.myComputers']);
    for (const [path, method, title] of [['login', 'showLogin', 'login.title'], ['login', 'showUnreachable', 'unreach.title']]) {
      await page.eval(`import('/js/views/' + ${lit(path)} + '.js').then(view => { view[${lit(method)}](); return true; })`);
      await waitForLayout(page);
      await rowsFit(page, '.topbar .title-row');
      assert.equal(await page.eval("document.querySelector('h1').textContent.trim()"), WEB_TEXTS[lang][title]);
      await capture(page, `window-title-${method}-${lang}`);
    }
    await page.eval(`(async () => {
      const { state } = await import('/js/state.js');
      const { renderMcpApproval } = await import('/js/views/mcp-approval.js');
      state.view = 'mcp-approval';
      const fetchReal = window.fetch;
      window.fetch = (path, options) => String(path).startsWith('/api/mcp/approval?')
        ? Promise.resolve(Response.json({ name: 'Studio Assistant', callback: 'localhost', signedIn: false }))
        : fetchReal(path, options);
      await renderMcpApproval();
      window.fetch = fetchReal;
    })()`);
    await waitForLayout(page);
    await rowsFit(page, '.topbar .title-row');
    await capture(page, `window-title-approval-${lang}`);
    const words = (key, values) => WEB_TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => values[k]);
    const names = [
      '', ai[0].name, words('ai.names.two', { name: ai[0].name, other: ai[1].name }),
      words('ai.names.more', { name: ai[0].name, n: 3 }),
    ];
    for (const [i, count] of [0, 1, 2, 4].entries()) {
      const sessions = ai.slice(0, count);
      const device = { id: 'desk', name: 'Studio workstation', online: true, ai: { sessions } };
      await page.eval(`fixture.showDevices(${lit([device])})`);
      const [text, title] = await page.eval(`(() => {
        const presence = document.querySelector('.card .presence');
        return [presence.textContent, presence.title];
      })()`);
      assert.equal(title, sessions.map(({ name }) => name).join('\n'));
      assert.equal(text, count
        ? WEB_TEXTS[lang]['status.online'] + ' · ' + words(count === 1 ? 'status.aiUsing' : 'status.aiUsingMany', { name: names[i] })
        : WEB_TEXTS[lang]['status.online']);
    }
    await openSession(page);
    const update = (sessions) => page.eval(`(() => {
      const { toolbar, device } = fixture.launchSession;
      const notes = [];
      const original = toolbar.s.note;
      toolbar.s.note = (text) => notes.push(text);
      try {
        toolbar.showAi({ ...device, ai: { sessions: ${lit(sessions)} } });
      } finally {
        toolbar.s.note = original;
      }
      return { notes, hidden: toolbar.aiLine.hidden, title: toolbar.aiText.title, text: toolbar.aiText.textContent };
    })()`);
    for (const [i, count] of [0, 1, 2, 4].entries()) {
      const sessions = ai.slice(0, count);
      const got = await update(sessions);
      assert.equal(got.hidden, count === 0);
      assert.equal(got.text, count ? words(count === 1 ? 'tb.aiAlso' : 'tb.aiAlsoMany', { name: names[i] }) : '');
      assert.equal(got.title, sessions.map(({ name }) => name).join('\n'));
      const previous = [4, 0, 1, 2][i];
      assert.deepEqual(got.notes, (count < previous ? ai.slice(count, previous) : ai.slice(previous, count))
        .map(({ name }) => words(count < previous ? 'tb.aiStopped' : 'tb.aiStarted', { name })));
    }
    assert.equal(await page.eval('fixture.launchSession.root.dataset.layout'), 'landscape');
    for (const layout of ['landscape', 'portrait']) {
      if (layout === 'portrait') await activate(page, '[data-layout-switch]');
      for (const theme of ['light', 'dark']) {
        await page.eval(`import('/js/appearance.js').then(({ browserAppearance }) => browserAppearance().set(${lit(theme)}))`);
        for (const width of widths) {
          await page.metrics(width, 850);
          await waitForLayout(page);
          assert.equal(await rowsFit(page, '.toolbar .title-row'), layout === 'portrait' ? 2 : 1, `${layout} ${theme} ${width}`);
          assert.equal(await page.eval('fixture.launchSession.root.dataset.layout'), layout);
          const overflow = await page.eval('!fixture.launchSession.toolbar.overflow.el.hidden');
          if (overflow) await activate(page, '.tool-more');
          await toolReachability(page);
          if (width === 420 && layout === 'landscape') {
            assert.ok(await page.eval("!document.querySelector('.tool-more .dot').hidden"));
            const clip = '.menu:not([hidden]) [data-tool-action="clipboard"]';
            assert.equal(await page.eval(`document.querySelector(${lit(clip)}).querySelector('.tool-badge').textContent`), '2');
            await activate(page, clip);
            assert.equal(await page.eval('fixture.launchSession.toolbar.panelKind'), 'clip');
            await page.eval('fixture.launchSession.toolbar.closePanel(fixture.launchSession.stage)');
          } else if (overflow) await activate(page, '.tool-more');
          if (theme === 'dark' && (width === 1280 || width === 420)) await capture(page, `window-title-remote-${lang}-${layout}-${width}`);
        }
      }
      await page.metrics(1280, 850);
      await waitForLayout(page);
    }
  });

  test(`phone toolbar uses at most two rows in ${lang}`, { timeout: 30000 }, async (t) => {
    const { page, load } = await launch(t);
    await page.metrics(390, 844, true);
    await load({ lang });
    await openSession(page);
    for (const [width, height, rows] of [[390, 844, 2], [844, 390, 1]]) {
      await page.metrics(width, height, true);
      await waitForLayout(page);
      const result = await page.eval(`(() => {
        const toolbar = fixture.launchSession.toolbar;
        const shown = node => node.getClientRects().length > 0;
        return { docked: toolbar.docked, rows: [...toolbar.el.querySelectorAll('.tool-main')].filter(shown).length,
          switch: shown(toolbar.layoutSwitch), fits: [...toolbar.el.querySelectorAll('.tool-main')].every(row => row.scrollWidth <= row.clientWidth) };
      })()`);
      assert.deepEqual(result, { docked: false, rows, switch: false, fits: true });
      const overflow = await page.eval('!fixture.launchSession.toolbar.overflow.el.hidden');
      if (overflow) await activate(page, '.tool-more');
      await toolReachability(page);
      if (overflow) await activate(page, '.tool-more');
      await capture(page, `window-title-phone-${lang}-${width}`);
    }
  });
}

test('overlay, resizing, fullscreen and reload preserve the live toolbar or its layout choice', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await emulateTitleBar(page, { overlay: true });
  await page.metrics(1280, 850);
  await load({ touch: false });
  await insets(page, { x: 20, right: 232, height: 32 });
  await openSession(page);
  const s = 'fixture.launchSession';
  await rowsFit(page, '.toolbar .title-row', { left: 20 });
  await activate(page, '.toolbar [aria-controls="connection-details"]');
  assert.equal(await page.eval(`${s}.toolbar.panelKind`), 'connection');
  await selectOverlay(page, false);
  assert.ok(await page.eval(`!${s}.toolbar.docked && ${s}.toolbar.panelKind === 'connection' && ${s}.toolbar.tools === titleTools`));
  await selectOverlay(page, true);
  assert.ok(await page.eval(`${s}.toolbar.docked && ${s}.toolbar.panelKind === 'connection' && ${s}.toolbar.tools === titleTools`));
  assert.ok(await page.eval(`(() => {
    const bar = ${s}.toolbar.el.getBoundingClientRect();
    return ${s}.stage.getBoundingClientRect().top >= bar.bottom &&
      ${s}.toolbar.panels.getBoundingClientRect().top >= bar.bottom;
  })()`));
  await activate(page, '[data-layout-switch]');
  const { result } = await page.send('Runtime.evaluate', { expression: `${s}.toolbar.toggleFullscreen()`, userGesture: true, awaitPromise: true });
  assert.ok(result);
  await page.until(`document.fullscreenElement && !${s}.toolbar.docked`, 'floating in fullscreen');
  assert.ok(await page.eval(`!${s}.toolbar.second.hidden && !${s}.toolbar.el.classList.contains('shown')`));
  await page.eval('document.exitFullscreen().then(() => true)');
  await page.until(`${s}.toolbar.docked && ${s}.root.dataset.layout === 'portrait'`, 'restore installed portrait title');
  page.ws.addEventListener('message', function acceptReload(event) {
    if (JSON.parse(event.data).method !== 'Page.javascriptDialogOpening') return;
    page.ws.removeEventListener('message', acceptReload);
    void page.send('Page.handleJavaScriptDialog', { accept: true });
  });
  await page.send('Page.reload', {});
  await page.until('!!window.fixture?.revealed && typeof titleTools === "undefined"', 'reloaded session fixture');
  await insets(page, { x: 20, right: 232, height: 32 });
  await openSession(page);
  assert.equal(await page.eval(`${s}.root.dataset.layout`), 'portrait');
  const expression = `(async () => {
    const child = window.open('/terminal.html');
    if (!child) throw new Error('child window did not open');
    try {
      await new Promise((resolve, reject) => {
        const timer = setInterval(() => {
          if (!child.fixture?.revealed) return;
          clearInterval(timer);
          clearTimeout(limit);
          resolve();
        }, 30);
        const limit = setTimeout(() => { clearInterval(timer); reject(new Error('child fixture did not load')); }, 8000);
      });
      const saved = child.sessionStorage.getItem('deskway.session.layout');
      const shape = child.matchMedia('(orientation: portrait)').matches ? 'portrait' : 'landscape';
      child.fixture.preparePanel({ view: 'desktop' });
      return [saved, shape, child.fixture.launchSession.root.dataset.layout];
    } finally { child.close(); }
  })()`;
  const reply = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  assert.equal(reply.result.exceptionDetails, undefined, reply.result.exceptionDetails?.exception?.description);
  const fromOpener = reply.result.result.value;
  assert.equal(fromOpener[0], 'portrait');
  assert.equal(fromOpener[1], fromOpener[2]);
});

test('the Mac title bar leaves room on the left and keeps the sign-in form when toggled', async (t) => {
  const { page, load } = await launch(t);
  await emulateTitleBar(page, { overlay: true, mac: true });
  await page.metrics(760, 550);
  await load({ touch: false });
  await insets(page, { x: 88, right: 0, height: 32 });
  await page.eval(`import('/js/views/login.js').then(({ showLogin }) => { showLogin(); })`);
  await waitForLayout(page);
  await rowsFit(page, '.topbar .title-row', { left: 88, right: 0 });
  assert.equal(await page.eval("getComputedStyle(document.querySelector('.shell-caption-line')).display"), 'none');
  await page.eval(`window.loginInput = document.querySelector('[autocomplete=username]'); loginInput.value = 'Building 4'; loginInput.focus()`);
  for (const enabled of [false, true]) {
    await selectOverlay(page, enabled);
    assert.equal(await page.eval("document.querySelector('.topbar').classList.contains('window-caption')"), enabled);
    assert.equal(await page.eval("loginInput.isConnected && loginInput.value === 'Building 4' && document.activeElement === loginInput"), true);
  }
});
