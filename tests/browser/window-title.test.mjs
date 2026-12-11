import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { activate, capture, emulateTitleBar, insets, launch } from './harness.mjs';

const widths = [1280, 760, 420];
const ai = ['Claude', 'Codex', 'Cursor', 'Assistant'].map((name, i) => ({ name, since: i + 1 }));
const shortName = 'DESK_WEST';
const longName = 'DESK_WEST_Studio_Workstation01';
const waitForLayout = (page) => page.eval('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))');
const selectOverlay = (page, enabled) => page.eval(`testOverlay.matches = ${lit(enabled)}; testOverlay.dispatchEvent(new Event('change'))`);
const setTheme = (page, theme) => page.eval(`import('/js/appearance.js').then(({ browserAppearance }) => browserAppearance().set(${lit(theme)}))`);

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
          // Before the space to drag, the middle of the 40 px bar. After it, the middle of the system's buttons.
          controls.some(el => { const box = el.getBoundingClientRect();
            const middle = box.left < drag.getBoundingClientRect().left ? ${lit(Math.max(40, height) / 2)} : ${lit(height / 2)};
            return Math.abs(box.top + box.height / 2 - middle) > 1; })),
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

async function openSession(page, name = shortName) {
  await page.eval(`fixture.preparePanel({ view: 'desktop', name: ${lit(name)} })`);
  await page.until("fixture.launchSession?.connected && fixture.launchSession.link.deskState === 'open'", 'connected desktop');
  await page.eval(`(() => {
    const s = fixture.launchSession;
    s.toolbar.route({ state: 'ready', route: 'direct', rtt: 12, bars: 4 });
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
    await page.eval(`fixture.showDevices(${lit([{ id: 'desk', name: shortName, online: true }, { id: 'studio', name: longName, online: true }])})`);
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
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
        if (theme === (width === 760 ? 'dark' : 'light')) await capture(page, `window-title-computers-${lang}-${width}`);
      }
    }
    await page.metrics(1280, 850);
    await page.eval(`(async () => {
      const { state } = await import('/js/state.js');
      const { renderDetail } = await import('/js/views/detail.js');
      state.deviceId = 'studio';
      renderDetail();
    })()`);
    await waitForLayout(page);
    await rowsFit(page, '.topbar .title-row');
    assert.ok(await page.eval(`!!document.querySelector('.caption-action-slot .heading-end button') &&
      document.querySelector('.page-head .heading').offsetHeight === 0`));
    await capture(page, `window-title-detail-${lang}`);
    assert.equal(await page.eval("document.querySelector('.caption-back').textContent.trim()"), WEB_TEXTS[lang]['nav.myComputers']);
    await page.metrics(420, 850);
    await waitForLayout(page);
    await rowsFit(page, '.topbar .title-row');
    assert.ok(await page.eval(`!!document.querySelector('.computer-status .heading-end button') &&
      document.querySelector('.page-head .heading').offsetHeight === 0`));
    await page.metrics(1280, 850);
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
      const device = { id: 'desk', name: shortName, online: true, ai: { sessions } };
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
    await openSession(page, lang === 'en' ? shortName : longName);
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
    await update(ai.slice(0, 1));
    assert.equal(await page.eval('fixture.launchSession.root.dataset.layout'), 'landscape');
    for (const layout of ['landscape', 'portrait']) {
      if (layout === 'portrait') await activate(page, '[data-layout-switch]');
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme);
        for (const width of widths) {
          await page.metrics(width, 850);
          await waitForLayout(page);
          assert.equal(await rowsFit(page, '.toolbar .title-row'), layout === 'portrait' ? 2 : 1, `${layout} ${theme} ${width}`);
          assert.equal(await page.eval('fixture.launchSession.root.dataset.layout'), layout);
          if (layout === 'portrait') {
            assert.ok(await page.eval(`(() => {
              const { caption, second } = fixture.launchSession.toolbar;
              const effect = caption.querySelector('.shell-caption-line');
              const glow = effect.querySelector('.glow').getBoundingClientRect();
              const line = effect.querySelector('.line').getBoundingClientRect();
              return line.height === 2 && glow.height >= line.height && glow.height <= 8 &&
                line.bottom === glow.bottom && line.bottom === second.getBoundingClientRect().top - 1;
            })()`), `caption line above the tools at ${width}px`);
          }
          if (width === 1280) {
            assert.equal(await page.eval("document.querySelector('.tool-ai-caption > span:last-child').textContent"),
              words('tb.aiName', { name: ai[0].name }));
          }
          const overflow = await page.eval('!fixture.launchSession.toolbar.overflow.el.hidden');
          if (overflow) await activate(page, '.tool-more');
          await toolReachability(page);
          if (width === 420 && layout === 'landscape') {
            assert.ok(await page.eval(`(() => {
              const { aiCaption, aiCaptionName, name, nameMeasure } = fixture.launchSession.toolbar;
              const text = name.querySelector('.tool-name-text');
              const measured = text.textContent.slice(0, 4) + '…';
              return aiCaption.getClientRects().length && !aiCaptionName.getClientRects().length &&
                nameMeasure.textContent === measured && text.clientWidth > nameMeasure.getBoundingClientRect().width &&
                text.clientWidth < text.scrollWidth;
            })()`), 'AI dot and at least four characters of the computer name');
            assert.ok(await page.eval("!document.querySelector('.tool-more .dot').hidden"));
            const clip = '.menu:not([hidden]) [data-tool-action="clipboard"]';
            assert.equal(await page.eval(`document.querySelector(${lit(clip)}).querySelector('.tool-badge').textContent`), '2');
            await activate(page, clip);
            assert.equal(await page.eval('fixture.launchSession.toolbar.panelKind'), 'clip');
            await page.eval('fixture.launchSession.toolbar.closePanel(fixture.launchSession.stage)');
          } else if (overflow) await activate(page, '.tool-more');
          if ((width === 1280 && theme === 'dark') || (width === 420 && theme === 'light')) {
            await capture(page, `window-title-remote-${lang}-${layout}-${width}`);
          }
        }
      }
      await page.metrics(1280, 850);
      await waitForLayout(page);
    }
  });

  test(`phone toolbar uses at most two rows in ${lang}`, { timeout: 30000 }, async (t) => {
    const { page, load } = await launch(t);
    await page.metrics(390, 844, true, 1);
    await load({ lang });
    await openSession(page);
    for (const [width, height, rows] of [[390, 844, 2], [844, 390, 1]]) {
      await page.metrics(width, height, true, 1);
      await setTheme(page, rows === 2 ? 'light' : 'dark');
      await waitForLayout(page);
      const result = await page.eval(`(() => {
        const toolbar = fixture.launchSession.toolbar;
        const shown = node => node.getClientRects().length > 0;
        return { docked: toolbar.docked, rows: [...toolbar.el.querySelectorAll('.tool-main')].filter(shown).length,
          switch: shown(toolbar.layoutSwitch), fits: [...toolbar.el.querySelectorAll('.tool-main')].every(row => row.scrollWidth <= row.clientWidth) };
      })()`);
      assert.deepEqual(result, { docked: false, rows, switch: false, fits: true });
      if (rows === 2) {
        const shown = await page.eval(`(() => {
          const { main, second, name, routeButton, tools, folded } = fixture.launchSession.toolbar;
          const names = (row, buttons) => buttons.filter(el => el?.parentElement === row && el.getClientRects().length);
          return { top: names(main, [name, routeButton, tools.picture, tools.end]).length,
            keysOnSecond: names(second, [tools.touch, tools.mouse, tools.keyboard, tools.clipboard]).length, folded };
        })()`);
        assert.equal(shown.top, 4, JSON.stringify(shown));
        assert.equal(shown.keysOnSecond, 4, JSON.stringify(shown));
      }
      const overflow = await page.eval('!fixture.launchSession.toolbar.overflow.el.hidden');
      if (overflow) await activate(page, '.tool-more');
      await toolReachability(page);
      if (overflow) await activate(page, '.tool-more');
      if (rows === 2 && lang === 'zh-Hans') {
        const result = await page.eval(`(() => {
          const original = window.matchMedia;
          window.matchMedia = (query) => query === '(display-mode: standalone)' ? { matches: true } : original(query);
          const { toolbar } = fixture.launchSession;
          const { pointer, screen } = toolbar.tools;
          const hidden = [pointer.hidden, screen.hidden];
          pointer.hidden = screen.hidden = false;
          window.restorePhoneWindow = () => {
            window.matchMedia = original;
            [pointer.hidden, screen.hidden] = hidden;
            toolbar.fit();
          };
          toolbar.fit();
          return { folded: toolbar.folded, fits: toolbar.second.scrollWidth <= toolbar.second.clientWidth,
            allPresent: Object.entries(titleTools).every(([key, button]) => key === 'layout' || (button && !button.hidden)) };
        })()`);
        // How many must give way depends on the machine's Chinese font, the order does not.
        assert.deepEqual(result.folded, ['full', 'sound'].slice(0, result.folded.length));
        assert.deepEqual([result.fits, result.allPresent], [true, true]);
        if (result.folded.length) await activate(page, '.tool-more');
        await toolReachability(page);
        if (result.folded.length) await activate(page, '.tool-more');
      }
      await page.eval(`(async () => {
        const { toolbar } = fixture.launchSession;
        toolbar.show();
        await Promise.all(toolbar.el.getAnimations().map(({ finished }) => finished));
      })()`);
      await capture(page, `window-title-phone-${lang}-${width}`);
      if (rows === 2 && lang === 'zh-Hans') await page.eval('restorePhoneWindow()');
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

test('connection method panel fits both orientations and presents each language', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  for (const [lang, heading, names] of [
    ['en', 'Connection method', ['Standard', 'Jitter resistant', 'Loss based', 'UDP relay', 'TLS relay']],
    ['zh-Hans', '连接方案', ['标准', '抗抖动', '按丢包调速', '中转 UDP', '中转 TLS']],
    ['zh-Hant', '連線方案', ['標準', '抗抖動', '依封包遺失調速', 'UDP 中繼', 'TLS 中繼']],
  ]) {
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await page.metrics(width, height, true);
      await load({ lang });
      await openSession(page);
      await page.eval(`(() => {
        const s = fixture.launchSession;
        localStorage.removeItem('deskway.method.' + s.device.id);
        s.link.stats.stop();
        s.connection.iceServers = [{ urls: 'turn:relay.example.test?transport=udp' }];
        s.link.stats.publish({ path: { route: 'direct' }, current: { bitrate: 2_000_000, rtt: 12 },
          previous: {}, mode: 'smooth' }, { now: 1000, received: 2_000_000, transport: { pair: 'fixture', counters: [1] } });
        s.caps.add('reprobe');
        s.details.update({ path: { route: 'direct' }, current: { bitrate: 2_000_000 }, previous: {}, reprobe: true });
        s.toolbar.togglePanel('connection');
      })()`);
      await page.until('document.querySelector("#connection-details").getClientRects().length > 0', 'connection details');
      const result = await page.eval(`(() => {
        const panel = document.querySelector('#connection-details');
        const list = panel.querySelector('fieldset');
        const box = panel.parentElement.getBoundingClientRect();
        return {
          rows: [...list.querySelectorAll('label')].map(row => {
            const input = row.querySelector('input');
            return { name: row.querySelector('.list-name').textContent, info: row.querySelector('.list-sub').textContent,
              disabled: input.disabled, checked: input.checked, reason: !row.querySelector('.method-reason').hidden };
          }),
          heading: list.querySelector('legend').textContent,
          best: list.querySelector('.list-end').textContent,
          fits: box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1 && list.scrollWidth <= list.clientWidth,
          measure: !panel.querySelector('.connection-actions').hidden,
        };
      })()`);
      assert.equal(result.heading, heading);
      assert.deepEqual(result.rows.map((row) => row.name), names);
      assert.deepEqual(result.rows.map((row) => [row.checked, row.disabled, row.reason]),
        [[true, false, false], [false, false, false], [false, false, false], [false, false, false], [false, true, true]]);
      assert.ok(result.rows.every((row) => row.info.length) && result.measure && result.fits, `${lang} ${width}: ${lit(result)}`);
      assert.match(result.best, /2 Mbps/);
      await page.eval("document.querySelector('#connection-details input[value=steady]').click()");
      await page.until('fixture.launchSession.connection.method.id === "steady"', 'steady method selected');
      assert.equal(await page.eval("fixture.launchFrames.findLast(frame => frame.message.t === 'rate-strategy').message.strategy"), 'steady');
      await page.eval("localStorage.removeItem('deskway.method.' + fixture.launchSession.device.id)");
    }
  }
});
