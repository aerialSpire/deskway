import { test } from 'node:test';
import assert from 'node:assert/strict';
import { click, hover, heldPress, keyboardOf } from '../browser-input.mjs';
import { LANGS, lit, tap, WEB_TEXTS } from '../e2e/harness.mjs';
import { workspaceModes, desktopControls, checkToast, checkToolbar, enterDetailTool, activate, capture, clickSteady, emulateTitleBar, insets, launch, settle } from './harness.mjs';

const widths = [1280, 760];
const ai = ['Claude', 'Codex', 'Cursor', 'Assistant'].map((name, i) => ({ name, since: i + 1 }));
const shortName = 'DESK_WEST';
const TEXTS = WEB_TEXTS.en;
const longName = 'DESK_WEST_Studio_Workstation01';
const selectOverlay = (page, enabled) => page.eval(`testOverlay.matches = ${lit(enabled)}; testOverlay.dispatchEvent(new Event('change'))`);
const setTheme = (page, theme) => page.eval(`import('/js/core/appearance.js').then(({ browserAppearance }) => browserAppearance().set(${lit(theme)}))`);

async function rowsFit(page, selector, { left = 0, right = 232, height = 32 } = {}) {
  const report = await page.eval(`(async () => {
    const shown = (node) => node.getClientRects().length > 0;
    const measure = () => [...document.querySelectorAll(${lit(selector)})].filter(shown).map((row, i) => {
      const items = [...row.querySelectorAll(':scope > :is(.app-bar-start, .app-bar-slot, .app-bar-drag, .app-bar-end)')].filter(shown);
      const rects = items.map(el => el.getBoundingClientRect()).sort((a,b) => a.left - b.left);
      const first = rects[0], last = rects.at(-1);
      const drag = row.querySelector('.app-bar-drag');
      const controls = [...row.querySelectorAll('button:not(.menu-item)')].filter(shown);
      const region = (el) => getComputedStyle(el).getPropertyValue('-webkit-app-region');
      return {
        overlap: rects.some((box, j) => j > 0 && rects[j-1].right > box.left + 0.5),
        system: i === 0 && (first.left < ${lit(left)} || last.right > innerWidth - ${lit(right)} ||
          controls.some(el => { const box = el.getBoundingClientRect();
            // The end's buttons share the system buttons' middle line; the rest the tabs' (docs/design.md).
            const middle = el.closest('.app-bar-end') ? ${lit(height / 2)} : ${lit(Math.max(40, height) / 2)};
            return box.left < ${lit(left)} || box.right > innerWidth - ${lit(right)} ||
              Math.abs(box.top + box.height / 2 - middle) > 1; })),
        drag: region(drag) === 'drag' && drag.getBoundingClientRect().width >= 16,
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

// The desktop signal stays on the picture, including in full screen.
const signalInSight = "document.querySelector('.toolbar .lat')";

async function openDesktop(page, name = shortName) {
  await page.eval(`fixture.preparePanel({ view: 'desktop', name: ${lit(name)} })`);
  await enterDetailTool(page);
  await page.until('fixture.launchSession?.connected && fixture.launchSession.live', 'connected desktop');
}

// The desktop's actions stay on the picture even when the title runs out of space.
async function barFits(page) {
  return page.eval(`(async () => {
    await new Promise(requestAnimationFrame);
    const shown = (el) => el.getClientRects().length > 0;
    const bar = document.querySelector('.app-bar');
    // What takes a place in the row: lines drawn over the bar stand apart.
    const placed = (el) => shown(el) && !['absolute', 'fixed'].includes(getComputedStyle(el).position) && el.getBoundingClientRect().width > 0;
    const items = [...bar.children].filter(placed).map((el) => el.getBoundingClientRect()).sort((a, b) => a.left - b.left);
    const overlap = items.some((box, i) => i && items[i - 1].right > box.left + 0.5);
    const inside = items.every((box) => box.left >= 0 && box.right <= innerWidth + 0.5);
    const actions = [...document.querySelectorAll('.session .toolbar button.tool')].filter((button) => !button.hidden);
    return { overlap, inside, reachable: actions.every(shown), actions: actions.length };
  })()`);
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
        await settle(page);
        assert.equal(await rowsFit(page, '.app-bar'), 1, `${theme} ${width}`);
        assert.equal(await page.eval("document.querySelectorAll('[data-page=list] h1').length"), 1);
        const account = await page.eval("document.querySelector('.app-bar-account').getBoundingClientRect().width");
        assert.ok(account > 0);
        if (width === 760) {
          await activate(page, '.app-bar-account');
          const items = await page.eval("[...document.querySelectorAll('.app-bar-account + .menu:popover-open :is(.menu-item-label, .menu-label)')].map(el => el.textContent.trim())");
          for (const key of ['lang.label', 'appearance.label', 'scanOpen.title']) assert.ok(items.includes(WEB_TEXTS[lang][key]), key);
          await activate(page, '.app-bar-account');
        }
        if (theme === (width === 760 ? 'dark' : 'light')) await capture(page, `window-title-computers-${lang}-${width}`);
      }
    }
    await page.metrics(1280, 850);
    await page.eval(`(async () => {
      const { state } = await import('/js/frames/app/state.js');
      const { renderDetail } = await import('/js/pages/detail.js');
      state.deviceId = 'studio';
      renderDetail();
    })()`);
    await settle(page);
    await rowsFit(page, '.app-bar');
    const detailUnderBar = `(() => {
      const bar = document.querySelector('.app-bar');
      const heading = document.querySelector('[data-page=detail] .heading');
      return heading.getBoundingClientRect().top >= bar.getBoundingClientRect().bottom &&
        !bar.querySelector('h1') && !!heading.querySelector('.title-back')?.getClientRects().length &&
        !!heading.querySelector('.heading-end button')?.getClientRects().length &&
        heading.querySelector('h1').textContent === ${lit(longName)};
    })()`;
    assert.ok(await page.eval(detailUnderBar));
    await capture(page, `window-title-detail-${lang}`);
    await page.metrics(760, 850);
    await settle(page);
    await rowsFit(page, '.app-bar');
    assert.ok(await page.eval(detailUnderBar));
    await page.metrics(1280, 850);
    for (const [method, title, selector] of [['showLogin', 'login.title', '.heading h1'], ['showUnreachable', 'unreach.title', '[data-page=unreachable] .empty h2']]) {
      await page.eval(`import('/js/pages/login.js').then(view => { view[${lit(method)}](); return true; })`);
      await settle(page);
      await rowsFit(page, '.app-bar');
      assert.equal(await page.eval(`document.querySelector(${lit(selector)}).textContent.trim()`), WEB_TEXTS[lang][title]);
      await capture(page, `window-title-${method}-${lang}`);
    }
    await page.eval(`(async () => {
      const { state } = await import('/js/frames/app/state.js');
      const { renderMcpApproval } = await import('/js/pages/mcp-approval.js');
      state.view = 'mcp-approval';
      const fetchReal = window.fetch;
      window.fetch = (path, options) => String(path).startsWith('/api/mcp/approval?')
        ? Promise.resolve(Response.json({ name: 'Studio Assistant', callback: 'localhost', signedIn: false }))
        : fetchReal(path, options);
      await renderMcpApproval();
      window.fetch = fetchReal;
    })()`);
    await settle(page);
    await rowsFit(page, '.app-bar');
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
        return [document.querySelector('.card .thumb-line')?.textContent ?? '', document.querySelector('.card .card-open').title];
      })()`);
      assert.equal(title, sessions.map(({ name }) => name).join('\n'));
      assert.equal(text, count
        ? words(count === 1 ? 'status.aiUsing' : 'status.aiUsingMany', { name: names[i] }) : '');
    }
    await openDesktop(page, lang === 'en' ? shortName : longName);
    assert.equal(await page.eval(`document.querySelector('#group-sidebar').classList.contains('sidebar-compact')`), false);
    const update = (sessions) => page.eval(`(async () => {
      const { state, setDevices } = await import('/js/frames/app/state.js');
      const before = document.querySelectorAll('.stack .note-card').length;
      setDevices(state.devices.map((device) => ({ ...device, ai: { state: 'on', sessions: ${lit(sessions)} } })));
      const caption = document.querySelector('.desktop-ai');
      return { hidden: caption.hidden, text: caption.textContent, title: caption.title,
        notes: [...document.querySelectorAll('.stack .note-card')].slice(before).map((el) => el.textContent) };
    })()`);
    for (const [i, count] of [4, 0, 1, 2, 4].entries()) {
      const sessions = ai.slice(0, count);
      const got = await update(sessions);
      assert.equal(got.hidden, count === 0);
      assert.equal(got.text, count ? words('tb.aiName', { name: names[[0, 1, 2, 3, 3][count]] }) : '');
      assert.equal(got.title, sessions.map(({ name }) => name).join('\n'));
      if (!i) continue;
      const previous = [4, 4, 0, 1, 2][i];
      assert.deepEqual(got.notes, (count < previous ? ai.slice(count, previous) : ai.slice(previous, count))
        .map(({ name }) => words(count < previous ? 'tb.aiStopped' : 'tb.aiStarted', { name })));
    }
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      for (const width of widths) {
        await page.metrics(width, 850);
        await settle(page);
        const fit = await barFits(page);
        assert.deepEqual(fit, { overlap: false, inside: true, reachable: true, actions: fit.actions }, `${theme} ${width}`);
        assert.ok(fit.actions >= 4);
        if ((width === 1280 && theme === 'dark') || (width === 760 && theme === 'light')) await capture(page, `window-title-remote-${lang}-${width}`);
      }
    }
  });
}

test('the installed workspace matches the browser caption and keeps one icon stroke', async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await emulateTitleBar(page, { overlay: true });
  await page.metrics(1280, 850);
  await loadTerminalTool('en', { portrait: false });
  await insets(page, { right: 232, height: 32 });
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    await settle(page);
    const result = await page.eval(`(() => {
      const color = document.createElement('i').style;
      color.backgroundColor = document.querySelector('meta[name="theme-color"]').content;
      const backgrounds = ['html', 'body', '.app-bar', '.terminal-workspace', '#group-sidebar']
        .map(selector => getComputedStyle(document.querySelector(selector)).backgroundColor);
      const icons = [...document.querySelectorAll('.app-bar-end button > svg')].filter(el => el.getClientRects().length);
      const strokes = icons.flatMap(icon => [...icon.children].map(shape => {
        const style = getComputedStyle(shape);
        return [style.vectorEffect, style.strokeWidth].join(' ');
      }));
      return { color: color.backgroundColor, backgrounds, count: icons.length, strokes: [...new Set(strokes)] };
    })()`);
    assert.deepEqual(result.backgrounds, Array(5).fill(result.color), theme);
    assert.equal(result.count, 4);
    assert.deepEqual(result.strokes, ['non-scaling-stroke 1.2px']);
  }
});

test('the app bar fits beside the system controls in a 420 px landscape window, the tools in the capsule', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await emulateTitleBar(page, { overlay: true });
  await page.metrics(1280, 850);
  await load({ touch: false });
  // My computers drawn: the app bar is made with the first page.
  await page.eval(`fixture.showDevices(${lit([{ id: 'desk', name: 'Desk', online: true }])})`);
  await insets(page, { right: 232, height: 32 });
  await page.metrics(420, 850);
  assert.equal(await rowsFit(page, '.app-bar'), 1);
  // Past the word, the four tools fold into the capsule.
  assert.deepEqual(await page.eval(`['.tool-switch', '.app-bar-capsule'].map((s) => getComputedStyle(document.querySelector(s)).display)`), ['none', 'block']);
});

for (const lang of LANGS) test('connection details stay anchored across overlay changes and the desktop keeps one toolbar in ' + lang,
  { timeout: 180000 }, async t => {
    const { page, load } = await launch(t);
    for (const phone of [false, true]) for (const caption of [false, true]) for (const theme of ['light', 'dark']) {
      const mode = [lang, phone ? 'portrait' : 'landscape', caption ? 'caption' : 'page', theme].join('-');
      const clear = await emulateTitleBar(page, { overlay: caption });
      await page.metrics(phone ? 560 : 1280, 850, phone, 1);
      await load({ lang, touch: phone, portrait: phone });
      await setTheme(page, theme);
      await insets(page, { x: phone ? 0 : 20, right: phone ? 138 : 232, height: 32 });
      await openDesktop(page);
      const s = 'fixture.launchSession';
      await desktopControls(page);
      await page.until(`!!(${signalInSight})`, 'the desktop\'s signal');
      await clickSteady(page, signalInSight, phone ? tap : undefined);
      await page.until(`document.querySelector('#connection-details')?.getClientRects().length > 0`, 'connection details');
      const under = `document.querySelector('#connection-details').parentElement.getBoundingClientRect().top >= document.querySelector('.app-bar').getBoundingClientRect().bottom`;
      assert.equal(await page.eval(under), true, 'the details open under the bar');
      for (const overlay of [!caption, caption]) {
        await selectOverlay(page, overlay);
        assert.equal(await page.eval(`!!document.querySelector('#connection-details')`), true, 'the details stay open');
        assert.ok(await page.eval(`document.querySelector('.app-bar').getBoundingClientRect().bottom <= ${s}.stage.getBoundingClientRect().top`));
      }
      await keyboardOf(page).key('Escape');
      await page.until("!document.querySelector('#connection-details')", 'details dismissed');
      await checkToolbar(page);
      await clickSteady(page, s + '.toolbar.full', phone ? tap : undefined);
      await page.until(`document.fullscreenElement === ${s}.el && document.fullscreenElement.matches('.session[data-full]')`,
        'the desktop fills the screen');
      const toolbar = '.session[data-full] .toolbar';
      assert.ok(await page.eval(`!!document.querySelector(${lit(toolbar + ' button[aria-label="' + WEB_TEXTS[lang]['tb.exitFull'] + '"]')})?.getClientRects().length`));
      await checkToolbar(page);
      await page.eval("import('/js/ui/toast.js').then(m => m.toast('Fullscreen feedback'))");
      await checkToast(page);
      assert.ok(await page.eval("!!document.fullscreenElement.querySelector('.toast')"));
      await hover(page, [180, 400]);
      await page.until(`!document.querySelector(${lit(toolbar)}).classList.contains('shown')`, mode + ' the toolbar slides away', 6000);
      await checkToolbar(page, '.session', '.toolbar-tab');
      const edge = () => page.eval(`(() => { const r = ${s}.stage.getBoundingClientRect(); return [r.left + 90, r.top + 1] })()`);
      await hover(page, await edge());
      await page.until(`!!document.querySelector(${lit(toolbar + '.shown')})`, 'stage edge reveals toolbar');
      await checkToolbar(page);
      await capture(page, 'edge-' + mode);
      await clickSteady(page, signalInSight, phone ? tap : undefined);
      await page.until("!!document.fullscreenElement?.querySelector('.connection-panel:popover-open')", 'full screen connection details');
      await clickSteady(page, signalInSight, phone ? tap : undefined);
      await page.until("!document.querySelector('.connection-panel')", 'signal dismisses details');
      const lock = locked => page.eval(`Object.defineProperty(document, 'pointerLockElement', { configurable: true,
        value: ${locked ? s + '.desktopStage ?? ' + s + '.stage' : 'null'} }); document.dispatchEvent(new Event('pointerlockchange'))`);
      await lock(true);
      await page.until(`!document.querySelector(${lit(toolbar + '.shown')})`, 'lock hides toolbar');
      await lock(false);
      await checkToolbar(page, '.session', '.toolbar-tab');
      await capture(page, 'handle-' + mode);
      const handle = "document.querySelector('.session[data-full] .toolbar-tab')";
      if (phone) await clickSteady(page, handle, tap);
      else await hover(page, '.session[data-full] .toolbar-tab');
      await page.until(`!!document.querySelector(${lit(toolbar + '.shown')})`, 'the tab brings the toolbar back');
      await checkToolbar(page);
      await clickSteady(page, s + '.toolbar.full', phone ? tap : undefined);
      await page.until(`!document.fullscreenElement && !${s}.toolbar.isFull`, 'back from full screen');
      await hover(page, await edge());
      await lock(true);
      await lock(false);
      assert.deepEqual(page.errors, [], mode);
      await clear();
    }
  });

test('the Mac title bar leaves room on the left and keeps the sign-in form when toggled', async (t) => {
  const { page, load } = await launch(t);
  await emulateTitleBar(page, { overlay: true, mac: true });
  await page.metrics(760, 550);
  await load({ touch: false });
  await insets(page, { x: 88, right: 0, height: 32 });
  await page.eval(`import('/js/pages/login.js').then(({ showLogin }) => { showLogin(); })`);
  await settle(page);
  await rowsFit(page, '.app-bar', { left: 88, right: 0 });
  assert.equal(await page.eval("document.querySelector('.app-bar > .shell-caption-line').offsetHeight"), 0);
  await page.eval(`window.loginInput = document.querySelector('[autocomplete=username]'); loginInput.value = 'Building 4'; loginInput.focus()`);
  for (const enabled of [false, true]) {
    await selectOverlay(page, enabled);
    assert.equal(await page.eval("document.documentElement.dataset.window"), enabled ? 'caption' : 'page');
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
      await page.metrics(width, height, width < height);
      await load({ lang, touch: width < height, portrait: width < height });
      await openDesktop(page);
      // A folded sidebar shows no signal: it is opened first, as a person would.
      if (width > height && await page.eval("!!document.querySelector('#group-sidebar.sidebar-compact')")) {
        await clickSteady(page, "document.querySelector('#group-toggle')");
        await page.until("!document.querySelector('#group-sidebar.sidebar-compact')", 'sidebar opened');
      }
      await page.until(`!!(${signalInSight})`, 'the desktop\'s own signal in sight');
      await page.eval(`(() => {
        const s = fixture.launchSession;
        localStorage.removeItem('deskway.method.' + s.device.id);
        s.link.stats.stop();
        s.connection.iceServers = [{ urls: 'turn:relay.example.test?transport=udp' }];
        s.caps.add('reprobe');
      })()`);
      await settle(page);
      if (width > height) assert.ok(await page.eval(`(() => {
        const bar = document.querySelector('.keypad.collapsed')?.getBoundingClientRect();
        const stage = fixture.launchSession.stage.getBoundingClientRect();
        return bar && Math.abs(bar.left - stage.left) < 1 && Math.abs(bar.right - stage.right) < 1;
      })()`), 'the collapsed keyboard follows the stage when the sidebar opens');
      await clickSteady(page, signalInSight, width < height ? tap : undefined);
      // The panel loads with its first use: the reading goes once it is open.
      await page.until('document.querySelector("#connection-details")?.getClientRects().length > 0', 'connection details');
      await page.eval(`fixture.launchSession.link.stats.publish({ path: { route: 'direct' }, current: { bitrate: 2_000_000, rtt: 12 },
        previous: {}, mode: 'smooth' }, { now: 1000, received: 2_000_000, transport: { pair: 'fixture', counters: [1] } })`);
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
          fits: box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1 && list.scrollWidth <= list.clientWidth
            && [...document.querySelectorAll('.terminal-tool > header')].every((bar) => box.top >= bar.getBoundingClientRect().bottom),
          measure: !panel.querySelector('.connection-actions').hidden,
        };
      })()`);
      assert.equal(result.heading, heading);
      assert.deepEqual(result.rows.map((row) => row.name), names);
      assert.deepEqual(result.rows.map((row) => [row.checked, row.disabled, row.reason]),
        [[true, false, false], [false, false, false], [false, false, false], [false, false, false], [false, true, true]]);
      assert.ok(result.rows.every((row) => row.info.length) && result.measure && result.fits, `${lang} ${width}: ${lit(result)}`);
      assert.match(result.best, /2 Mbps/);
      const { key } = keyboardOf(page);
      await key('Tab');
      assert.ok(await page.eval("document.activeElement.matches('.connection-details-head button')"));
      await key('Tab');
      assert.ok(await page.eval("document.activeElement.matches('.connection-methods input:checked')"));
      await key('ArrowDown');
      await page.until('fixture.launchSession.connection.method.id === "steady"', 'steady method selected');
      assert.equal(await page.eval("fixture.launchFrames.findLast(frame => frame.message.t === 'rate-strategy').message.strategy"), 'steady');
      await key('Escape');
      assert.ok(await page.eval("!document.querySelector('.connection-panel')"));
      await page.eval("localStorage.removeItem('deskway.method.' + fixture.launchSession.device.id)");
    }
  }
});

test('a silent peer and blocked replacement from detail', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 844);
  await loadControllerWindows();
  await clickSteady(page, "document.querySelector('.card-open')");
  await page.eval(`(async () => {
    localStorage.setItem('deskway.windows', '1');
    window.attempts = 0;
    window.open = () => { attempts++; return null; };
    window.windowsApi = await import('/js/frames/app/windows.js');
    window.peer = new BroadcastChannel('deskway.windows');
    peer.postMessage({ t: 'open', id: 'computer:first' });
  })()`);
  await page.until("windowsApi.windowOpen('first')", 'peer announced');
  await clickSteady(page, "document.querySelector('.preview.clickable')");
  await page.until("attempts && !windowsApi.windowOpen('first')", 'peer timeout and blocked popup', 3000);
  assert.equal(await page.eval('attempts'), 1);
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.toast')].map(el => el.innerText)"), [TEXTS['windows.blocked']]);
  await checkToast(page);
  await capture(page, 'blocked-detail');
});

test('an immediately blocked desktop opens locally after one attempt and explains once', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 844);
  await loadControllerWindows();
  await page.eval(`localStorage.setItem('deskway.windows', '1');
    window.attempts = 0;
    window.open = () => { attempts++; return null; }`);
  await clickSteady(page, "document.querySelector('.card-open')");
  await clickSteady(page, "document.querySelector('.preview.clickable')");
  await page.until("!!document.querySelector('.terminal-tool[data-tool=desktop] .desktop-surface')", 'local desktop');
  assert.equal(await page.eval('attempts'), 1);
  assert.equal(await page.eval(`[...document.querySelectorAll('.toast, .note-card')].filter(el =>
    el.getClientRects().length && el.innerText.includes(${lit(TEXTS['windows.blocked'])})).length`), 1);
  await capture(page, 'blocked-local');
});

test('detail keeps the loaded AI activity in the selected language', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 844);
  await loadControllerWindows();
  await page.eval(`(async () => {
    const { socket } = await import('/js/core/net.js');
    socket.isOpen = () => true;
    socket.sendNow = m => { if (m.query) window.auditProbe = m.probe; };
    const { state, setView } = await import('/js/frames/app/state.js');
    state.devices[0].tools = ['audit_read'];
    setView('detail', 'first');
    window.fold = document.querySelector('.audit .heading-toggle');
    fold.scrollIntoView({ block: 'center' });
  })()`);
  await clickSteady(page, 'fold');
  await page.eval(`import('/js/tools/ai/record.js').then(({ onAudit }) => onAudit({ device: 'first', probe: auditProbe,
    page: { total: 2, clients: ['Editor'], tools: ['read'], calls: [
      { at: 1000, session: 'one', client: 'Editor', tool: 'read', args: 'project.txt', result: 'ok' }
    ] }
  }))`);
  await page.until("!!document.querySelector('.audit-line')", 'loaded call', 3000);
  for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
    await clickSteady(page, "document.querySelector('.app-bar-language')");
    await clickSteady(page, `document.querySelector('.menu:popover-open [lang=${lang}]')`);
    await page.until(`document.documentElement.lang === '${lang}'`, lang);
    await page.until(`document.querySelector('.preview-hint')?.textContent === ${lit(WEB_TEXTS[lang]['detail.hint'])}`, 'detail redrawn');
    assert.deepEqual(await page.eval(`[fold.isConnected, fold.ariaExpanded, fold.textContent,
      document.querySelector('.audit-body > button').textContent, document.querySelector('.audit-line .col-args').innerText]`),
      [true, 'true', WEB_TEXTS[lang]['audit.title'], WEB_TEXTS[lang]['audit.earlier'], 'project.txt']);
    await capture(page, 'detail-record-' + lang);
  }
  // The next page of results arrives between pressing the first call and releasing it.
  await page.eval("document.querySelector('.audit').scrollIntoView({ block: 'end' })");
  await clickSteady(page, "document.querySelector('.audit-body > button')");
  await clickSteady(page, "document.querySelector('.audit-line')", heldPress(false, p => p.eval(`import('/js/tools/ai/record.js').then(({ onAudit }) => onAudit({ device: 'first', probe: auditProbe,
      page: { total: 2, clients: ['Editor'], tools: ['read'], calls: [
        { at: 900, session: 'one', client: 'Editor', tool: 'read', args: 'earlier.txt', result: 'ok' }
      ] }
    }))`)));
  assert.ok(await page.eval("document.activeElement.matches('.audit-line[aria-expanded=true]')"), 'the pressed call keeps focus and opens');
  // An offline placeholder replaces the preview, then the computer returns.
  for (const online of [false, true]) {
    await page.eval(`import('/js/frames/app/state.js').then(({ state, render }) => {
      state.devices[0].online = ${online};
      render();
    })`);
    await page.until(`!!document.querySelector('.preview.${online ? 'clickable' : 'offline'}')`, 'preview changed');
    await capture(page, 'record-online-' + online);
  }
  assert.deepEqual(await page.eval(`[fold.isConnected, fold.ariaExpanded, document.querySelectorAll('.audit-line').length,
    document.querySelector('.audit-line')?.ariaExpanded]`), [true, 'true', 2, 'true'], 'activity survives the change of preview');
});

test('the desktop moves to a window of its own, leaves a placeholder, and comes back', { timeout: 60000 }, async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 800);
  await load({ touch: false });
  // Windows this page opens, and the other windows' side of the channel they speak on.
  await page.eval(`(() => {
    localStorage.setItem('deskway.windows', '1');
    window.openedWindows = [];
    window.open = (url, name) => {
      const opened = { url, name, closed: false, focused: 0, focus() { this.focused++; }, close() { this.closed = true; } };
      openedWindows.push(opened);
      return opened;
    };
    window.otherWindows = new BroadcastChannel('deskway.windows');
    otherWindows.onmessage = ({ data }) => (window.windowMessages ??= []).push(data);
  })()`);
  await page.eval("fixture.preparePanel({ view: 'desktop', name: 'Workstation' })");
  await enterDetailTool(page);
  await page.until('openedWindows.length === 1', 'window opened');
  const id = await page.eval('new URL(openedWindows[0].url).searchParams.get("computer")');
  const placeholder = `document.querySelector('.terminal-tool .empty[data-over] h2')?.textContent === ${lit(TEXTS['windows.elsewhere'])}`;
  await page.until(placeholder, 'the placeholder');
  await capture(page, 'elsewhere');
  assert.deepEqual(await page.eval('openedWindows.map(({ url, name }) => [new URL(url).searchParams.get("computer"), name])'), [[id, `deskway-computer:${id}`]]);
  assert.equal(await page.eval('fixture.launchSession'), null, 'the desk is given up here');
  // Go to it: the same window comes forward.
  const action = key => `[...document.querySelectorAll('.empty[data-over] button')]
    .find(button => button.innerText === ${lit(TEXTS['windows.' + key])})`;
  await clickSteady(page, action('goTo'));
  assert.equal(await page.eval('openedWindows.length === 1 && openedWindows[0].focused'), 1);
  // Move it back: the window closes, and once it says so the desktop is here again.
  await clickSteady(page, action('moveBack'));
  assert.equal(await page.eval('openedWindows[0].closed'), true);
  await page.eval(`otherWindows.postMessage({ t: 'closed', id: ${lit('computer:' + id)} })`);
  await page.until('fixture.launchSession?.connected && fixture.launchSession.live', 'the desktop back here');
  // A window another tab opened says it is there: the placeholder stands in at once.
  await page.eval(`otherWindows.postMessage({ t: 'open', id: ${lit('computer:' + id)} })`);
  await page.until(placeholder, 'the placeholder for a window opened elsewhere');
  assert.equal(await page.eval('!!(' + action('goTo') + ')'), false);
  await page.eval(`otherWindows.postMessage({ t: 'closed', id: ${lit('computer:' + id)} })`);
  await page.until("!!document.querySelector('.screen-wall')?.offsetWidth", 'closing elsewhere returns to screens');
  assert.equal(await page.eval('fixture.launchSession'), null, 'only Move it back starts a local desktop');
  assert.deepEqual(page.errors, []);
});

test('Home picture opens details and its alert opens the waiting terminal', { timeout: 240000 }, t =>
  workspaceModes(t, async ({ page, phone, press, mode }) => {
    const last = mode.endsWith('dark') ? 'desktop' : 'files';
    const saved = JSON.stringify({ place: { tool: last, last, computer: 'first', at: {} } });
    await page.eval(`localStorage.setItem('deskway.terminals.fixture', ${lit(saved)})`);
    await page.eval("controllerShell.list('first', { rows: [{ id: 1 }, { id: 2, status: { plugin: 'Codex', state: 'waiting' } }] })");
    await page.until("import('/js/session/computers.js').then(m => m.pageComputers.rows.some(r => r.status?.state === 'waiting'))", 'waiting terminal');
    for (const [selector, name] of [['.thumb:not(.offline)', 'Workstation'], ['.thumb.offline', 'Backup computer']]) {
      for (const [x, y] of [[.5, .5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
        const point = await page.eval(`(async () => {
          const el = document.querySelector('${selector} .thumb-inner');
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          await new Promise(requestAnimationFrame);
          const r = el.getBoundingClientRect();
          return [r.left + 5 + ${x} * (r.width - 10), r.top + 5 + ${y} * (r.height - 10)];
        })()`);
        await (phone ? tap : click)(page, point);
        await page.until(`document.querySelector('[data-page=detail]')?.textContent.includes(${lit(name)})`, name + ' ' + point);
        assert.equal(await page.eval("localStorage.getItem('deskway.terminals.fixture')"), saved);
        await page.eval('history.back()');
        await page.until("!!document.querySelector('.card-open')", 'Home');
      }
    }
    await page.until("!!document.querySelector('.thumb-alert')", 'waiting alert');
    await page.eval("document.querySelector('.thumb-alert').scrollIntoView({ block: 'center' })");
    await press('.thumb-alert');
    await page.until('controllerShell.attached.includes(2)', 'waiting terminal attached');
    await page.eval('history.back()');
    await page.until("!!document.querySelector('.card-open')", 'Home after alert');
  }, { home: true, languages: LANGS }));
