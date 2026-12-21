import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hover, click, heldPress, keyboardOf } from '../browser-input.mjs';
import { centre, LANGS, lit, tap } from '../e2e/harness.mjs';
import { workspaceModes, controlsOf, visible, capture, settle, clickSteady, paintedContrast, launch } from './harness.mjs';

const states = [
  [{ device: { online: false } }, 'status.offline'], [{ running: false }, 'status.idle'],
  [{ connection: 'opening' }, 'route.connecting'], [{ connection: 'recovering' }, 'route.reconnecting'],
  [{ access: { reason: 'locked' } }, 'workspace.locked'], [{ access: { reason: 'locked', account: 'user' } }, 'workspace.locked'],
  [{ device: { online: true, version: 1 } }, 'update.required'],
  [{ device: { online: true, key_status: 'sign_in_again' } }, 'status.signInNeeded'],
  [{ access: { reason: 'permissions' } }, 'session.permissionsText'],
  [{ access: { reason: 'no_user_session' } }], [{ access: { reason: 'view_only' } }],
  [{ end: 'failed' }, 'session.cantConnect'], [{}, 'route.connected'],
  [{ health: { rtt: 12, bars: 4 } }], [{ health: { stale: true } }], [{ kept: true }],
  [{ kept: true, health: { rtt: 12, bars: 4 } }],
];

for (const place of ['Home', 'detail', 'terminal', 'desktop', 'files']) {
  const home = place === 'Home' || place === 'detail';
  test('mounted computer states in ' + place, { timeout: 180000 }, t => workspaceModes(t, async ({ page, phone, mode, press, lang }) => {
    const selector = {
      Home: '[data-page=list] .card .computer-status', detail: '[data-page=detail] .computer-status',
      terminal: phone ? '.terminal-portrait-computer > .computer-row small' : '.side-row[data-computer=first] .side-state',
      desktop: '.screen-wall [data-computer=first] small', files: '.drives [data-computer=first] small',
    }[place];
    await page.eval(`(async () => {
      const { state, setDevices, render } = await import('/js/frames/app/state.js');
      window.seen = Math.floor(Date.now() / 1000) - 180;
      setDevices(state.devices.map(d => d.id === 'first' ? { ...d, last_seen: seen } : d));
      if (${home}) render();
      const { pageComputers } = await import('/js/session/computers.js');
      window.link = pageComputers.link('first');
      link.readStatus = () => link.status;
    })()`);
    if (place === 'detail') await press('.card-open');
    if (!home) await page.eval(`import('/js/frames/workspace/open.js').then(m => m.openWorkspace({ type: 'tool', tool: '${place}' }))`);
    await page.until(visible(selector), mode + ' ' + place, 3000);
    await page.eval(`import('/js/session/workspace-state.js').then(({ workspaceStatus }) =>
      link.setStatus(workspaceStatus({ device: { online: true }, running: true, connection: 'active', access: { reason: 'locked' } })))`);
    await settle(page);
    await capture(page, 'lock-' + place + '-' + mode);
    if (home) {
      await page.eval("link.setStatus({ state: 'idle' })");
      const idle = await page.eval("import('/js/core/i18n.js').then(({ t }) => t('status.idle'))");
      assert.ok(idle && idle !== 'status.idle', lang + ' status.idle');
      const text = await page.eval(selector => document.querySelector(selector).innerText, selector);
      assert.equal(text.split(idle).length, 2, mode + ' ' + text);
      if (place === 'Home') await capture(page, 'online-' + mode);
    }
    if (!home) await press(phone ? '.workspace-heading .computer-filter' : '#group-sidebar .computer-filter');
    const check = compact => page.eval(`(async () => {
      const { t, agoText } = await import('/js/core/i18n.js');
      const failures = [];
      const { workspaceStatus } = await import('/js/session/workspace-state.js');
      const { computerState } = await import('/js/ui/computer-status.js');
      for (const [input, key] of ${lit(states)}) {
        const status = workspaceStatus({ device: { online: true }, running: true, connection: 'active', access: {}, ...input });
        link.setStatus(status);
        const expected = status.state === 'offline' ? t('status.offlineSince', { ago: agoText(seen) })
          : key ? t(key) : status.reason ? computerState(status) : [status.rtt && t('vitals.ms', { rtt: status.rtt }), status.stale && t('status.latencyStale'),
            status.kept && t('workspace.keepConnected')].filter(Boolean).join(' · ');
        const places = ${compact} ? [] : [document.querySelector('${selector}')];
        if (!${home}) places.push(document.querySelector('.menu:popover-open .menu-choice .menu-hint'));
        if (!${compact} && '${place}' === 'terminal') {
          if (!${phone}) places.push(document.querySelector('.tab[aria-selected=true]'), document.querySelector('.pane.focused .pane-computer'));
        }
        for (const node of places) {
          const words = [node?.innerText, node?.title, node?.getAttribute('aria-description'),
            node?.querySelector('[data-tip]')?.dataset.tip, node?.querySelector('.lat')?.ariaLabel];
          const tag = node?.matches('.tab, .pane-computer');
          const signal = node?.querySelector('.lat[role=button]');
          if (!node?.getClientRects().length || !words.some(word => word?.includes(expected))
            || (!key && !status.reason && !tag && !signal?.getClientRects().length)) failures.push([node?.className, expected, ...words]);
        }
      }
      return failures;
    })()`);
    const failures = await check(false);
    if (!phone && !home) {
      await press('#group-sidebar .computer-filter');
      await press('#group-toggle');
      await page.until(visible('#group-sidebar.sidebar-compact .computer-filter'), 'compact filter');
      await press('#group-sidebar .computer-filter');
      failures.push(...(await check(true)).map(row => ['compact', ...row]));
      await press('#group-sidebar .computer-filter');
      await press('#group-toggle');
      await page.until(visible('#group-sidebar:not(.sidebar-compact) .computer-filter'), 'expanded filter');
    }
    await capture(page, 'state-' + place + '-' + mode);
    assert.deepEqual(failures, [], mode + ' ' + place + ' ' + JSON.stringify(failures));
  }, { languages: LANGS, home }));
}

test('a reading during a press preserves the control and the computer heading', { timeout: 90000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 360 : 1280, 800, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await page.until(visible(phone ? '.terminal-portrait-row' : '.pane.focused'), 'connected');
    await page.eval(`(async () => {
      const { state, setDevices } = await import('/js/frames/app/state.js');
      setDevices(state.devices.map(d => d.id === 'second' ? { ...d, caps: [] } : d.id === 'first' ? { ...d, name: 'Developer Workstation '.repeat(5),
        displays: [{ id: '1', w: 1920, h: 1080 }], tools: ['x'] } : d));
      (await import('/js/ui/tip.js')).installClipTips('.tip-text');
      window.link = (await import('/js/session/computers.js')).pageComputers.link('first');
      // Background transport samples must not overwrite the injected state between down and up.
      link.readStatus = () => link.status;
      window.reading = rtt => link.setStatus({ state: 'ready', rtt, bars: 3, kept: true });
      reading(125);
    })()`);
    for (const [tool, root, control] of [
      ['terminal', phone ? '.terminal-portrait-computer > .computer-row' : '.side-row[data-computer=first]', '.lat'],
      ['desktop', '.screen-wall [data-computer=first]', '.card-open'],
      ['files', '.drives [data-computer=first]', '.drive-row .entry-open'],
    ]) {
      await page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
      if (phone && tool === 'desktop') {
        const old = '.screen-wall [data-computer=old]';
        assert.equal(await page.eval(`document.querySelector('${old} small').textContent`), 'Update required');
        assert.equal(await page.eval(`document.querySelector('${old} .thumb').textContent`), 'No picture');
        assert.equal(await page.eval("document.querySelector('.screen-wall [data-computer=second]').textContent.split('No desktop').length - 1"), 1);
      }
      const target = root + ' ' + control;
      await page.until(visible(target), target);
      await settle(page);
      await page.eval(`reading(125); document.querySelector('${target}').scrollIntoView({ block: 'center' })`);
      const measure = () => page.eval(`(() => {
        const host = document.querySelector('${root}');
        const scroll = host.closest('.view-set, .drives-table, .terminal-portrait-scroll');
        const state = host.querySelector('.lat, .computer-state');
        const text = state.lastElementChild;
        return [!scroll || scroll.scrollWidth === scroll.clientWidth, state.getBoundingClientRect().right <= innerWidth,
          text.scrollWidth <= text.clientWidth + 1, host.offsetHeight, host.nextElementSibling?.offsetTop];
      })()`);
      const steady = await measure();
      assert.deepEqual(steady.slice(0, 3), [true, true, true], tool);
      if (phone && tool === 'terminal') {
        for (const state of [{ state: 'idle' }, { state: 'failed' }, { state: 'blocked', reason: 'permissions' }]) {
          await page.eval(`link.setStatus(${JSON.stringify(state)})`);
          assert.deepEqual(await measure(), steady, state.state);
          await capture(page, state.state);
        }
        await clickSteady(page, "document.querySelector('.terminal-portrait-computer > .computer-row .computer-state[data-tip]')", tap);
        await page.until("document.querySelector('#clip-tip:not([hidden])')?.textContent.includes('Open Deskway')", 'permission details');
        assert.equal(await page.eval(`document.querySelector('${root} .computer-fold').ariaExpanded`), 'true', 'status details leave the computer expanded');
      }
      await page.eval(`reading(12); window.targetControl = document.querySelector('${target}');
        targetControl.focus(); window.hits = 0;
        targetControl.addEventListener('click', e => { hits++; e.stopImmediatePropagation(); e.preventDefault(); }, { capture: true, once: true })`);
      await clickSteady(page, 'targetControl', heldPress(phone, p => p.eval('reading(37)')));
      assert.ok(await page.eval('targetControl.isConnected && targetControl === document.activeElement'), target);
      assert.ok(await page.eval(`document.querySelector('${root} .lat').ariaLabel.includes('37')`), 'reading updated in ' + tool);
      await page.until('hits === 1', target + ' activated once', 3000);
      assert.ok(await page.eval(`(async () => {
        const signal = document.querySelector('${root} .lat');
        signal.focus();
        const { state, setDevices } = await import('/js/frames/app/state.js');
        setDevices(state.devices.map(d => d.id === 'first' ? { ...d, name: d.name + ' renamed' } : d));
        return signal === document.activeElement && signal.isConnected;
      })()`), tool + ' rename');
      await page.eval('reading(125)');
      await capture(page, 'long-' + tool + '-' + (phone ? 'phone' : 'wide'));
    }
  }
});

test('a focused home or detail signal survives the next reading', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 800);
  await loadControllerWindows();
  await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
    window.reading = rtt => pageComputers.link('first').setStatus({ state: 'ready', rtt, bars: 4 });
  })`);
  for (const view of ['list', 'detail']) {
    const line = `[data-page=${view}] .computer-status .lat`;
    await page.eval('reading(12)');
    await page.until(visible(line), line);
    assert.ok(await page.eval(`(() => {
      const signal = document.querySelector('${line}');
      signal.focus();
      reading(37);
      return signal === document.activeElement && signal.textContent.includes('37');
    })()`));
    await capture(page, 'reading-' + view);
    if (view === 'list') await clickSteady(page, "document.querySelector('.card-open')");
  }
});

for (const filter of [true, false]) test('a signal press survives a reading in the ' + (filter ? 'filter' : 'sidebar'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of filter ? [false, true] : [false]) {
    await page.metrics(phone ? 360 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
      window.link = pageComputers.link('first');
      link.readStatus = () => link.status;
      link.setStatus({ state: 'ready', rtt: 12, bars: 4 });
    })`);
    if (filter) await clickSteady(page, phone ? "document.querySelector('.workspace-heading .computer-filter')"
      : "document.querySelector('#group-sidebar .computer-filter')", phone ? tap : click);
    const root = filter ? '.menu:popover-open' : '.side-row[data-computer=first]';
    await page.eval(`window.signal = document.querySelector('${root} .lat'); signal.focus()`);
    if (filter) {
      await page.eval(`window.choice = signal.closest('.menu-choice').querySelector('.menu-item');
        choice.focus(); link.setStatus({ state: 'ready', rtt: 16, bars: 4 })`);
      assert.ok(await page.eval('choice === document.activeElement && choice.isConnected'));
      await keyboardOf(page).key('Tab');
      assert.ok(await page.eval("signal === document.activeElement && !choice.contains(signal)"));
      await page.eval("link.setStatus({ state: 'ready', rtt: 12, bars: 4 })");
    }
    await settle(page);
    const [x, y] = await centre(page, root + ' .lat .signal');
    if (filter && !phone) {
      const background = () => page.eval("getComputedStyle(signal.closest('.menu-choice')).backgroundColor");
      await hover(page, root + ' .menu-choice .menu-item-label');
      const fill = await background();
      assert.notEqual(fill, 'rgba(0, 0, 0, 0)');
      await hover(page, [x, y]);
      assert.equal(await background(), fill);
      await capture(page, 'filter-row-hover');
    }
    if (!filter) {
      await page.eval("import('/js/ui/tip.js').then(m => m.installClipTips('.tip-text'))");
      await hover(page, [x, y]);
      await page.until("document.querySelector('#clip-tip:popover-open')?.textContent.includes('12')", 'sidebar latency');
    }
    await heldPress(phone, p => p.eval(filter ? "link.setStatus({ state: 'ready', rtt: 37, bars: 4 })"
      : "link.setStatus({ state: 'ready', kept: true })"))(page, [x, y]);
    assert.ok(await page.eval('signal.isConnected && signal === document.activeElement'), 'signal keeps focus');
    await page.until(visible('.connection-panel .connection-details'), 'panel for Workstation', 3000);
    assert.ok(await page.eval("signal.ariaExpanded === 'true' && !signal.closest('button')"));
    assert.ok(await page.eval("!document.querySelector('#clip-tip:popover-open')"));
    const size = await page.eval(`(() => {
      const close = document.querySelector('.connection-details-head button');
      const icon = close.querySelector('svg').getBoundingClientRect();
      const edge = close.closest('.connection-details').querySelector('.connection-readings:not([hidden])').getBoundingClientRect().right;
      const stroke = getComputedStyle(close.querySelector('path'));
      const aligned = Math.abs(icon.right - icon.width * 2.5 / 12 + .5 - edge) < 1;
      return [close.offsetWidth, close.offsetHeight, icon.width, aligned, stroke.strokeWidth, stroke.vectorEffect, getComputedStyle(close).backgroundColor];
    })()`);
    assert.deepEqual(size, [...(phone ? [44, 44, 20] : [32, 32, 18]), true, '1px', 'non-scaling-stroke', 'rgba(0, 0, 0, 0)']);
    await capture(page, 'press-' + (filter ? phone ? 'phone' : 'wide' : 'kept'));
    if (filter) {
      const { key } = keyboardOf(page);
      await key('Escape');
      assert.ok(await page.eval(`signal === document.activeElement && signal.ariaExpanded === 'false'
        && !document.querySelector('.connection-panel') && signal.closest('.menu:popover-open') !== null`));
      await page.eval("link.setStatus({ state: 'ready', kept: true })");
      await clickSteady(page, "document.querySelector('.menu:popover-open .lat')", phone ? tap : click);
      await page.until(visible('.connection-panel'), 'kept connection');
      await page.eval("link.setStatus({ state: 'ready' })");
      await settle(page);
      assert.ok(await page.eval(`!signal.isConnected && signal.ariaExpanded === 'false'
        && !document.querySelector('.connection-panel') && choice === document.activeElement`), 'lost signal returns focus to its choice');
      await key('Escape');
      assert.ok(!await page.eval("!!document.querySelector('.menu:popover-open')"));
    }
    await page.eval("link.setStatus({ state: 'idle' })");
    await page.until("!document.querySelector('.connection-panel')", 'ending Workstation closes its own panel', 3000);
  }
});

test('an update is named once beside each preview and offline once on detail', async t => {
  const { page, loadControllerWindows, loadTerminalTool } = await launch(t);
  for (const lang of ['en', 'zh-Hans', 'zh-Hant']) {
    await page.metrics(360, 844, true, 1);
    const check = async (view, selector) => {
      await page.until(visible(selector), view);
      await page.eval(`document.querySelector('${selector}').scrollIntoView({ block: 'nearest' })`);
      await settle(page);
      await capture(page, 'update-' + view + '-' + lang);
      assert.deepEqual(await page.eval(`import('/js/core/i18n.js').then(({ t }) => {
        const text = document.querySelector('${selector}').innerText;
        return ['update.required', 'thumb.none'].map(key => text.split(t(key)).length - 1);
      })`), [1, 1], view);
    };
    await loadTerminalTool(lang, { portrait: true });
    await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'desktop' }))");
    await check('wall', '.screen-wall [data-computer=old]');
    await page.eval("history.replaceState(null, '', '/')");
    await loadControllerWindows();
    await page.eval(`import('/js/core/i18n.js').then(m => m.setLanguage('${lang}'))`);
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices, setView }) => {
      setDevices(state.devices.map((d, i) => i ? d : { ...d, version: d.version - 1, caps: [] }));
      setView('list');
    })`);
    await check('home', '.card');
    await clickSteady(page, "document.querySelector('.card-open')", tap);
    await check('detail', '[data-page=detail]');
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setView }) =>
      setView('detail', state.devices.find(d => !d.online).id))`);
    await page.until(visible('.preview.offline'), 'offline preview');
    assert.deepEqual(await page.eval(`import('/js/core/i18n.js').then(({ t }) => {
      const text = document.querySelector('[data-page=detail]').innerText.toLowerCase();
      return ['status.offline', 'detail.offline'].map(key => text.split(t(key).toLowerCase()).length - 1);
    })`), [1, 1], lang);
    await capture(page, 'offline-' + lang);
  }
});

test('portrait Retry is legible and retries the failed computer', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(360, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
    const link = pageComputers.link('first');
    link.readStatus = () => link.status;
    window.retries = 0;
    link.retry = () => retries++;
    link.setStatus({ state: 'failed' });
  })`);
  const heading = '.terminal-portrait-computer[data-state="failed"] > .computer-row';
  const retry = heading + ' button[data-i18n="terminal.retryNow"]:not([hidden])';
  for (const theme of ['light', 'dark']) {
    await page.eval(`import('/js/core/appearance.js').then(m => m.browserAppearance().set('${theme}'))`);
    await settle(page);
    const [contrast] = await paintedContrast(page, [retry]);
    await capture(page, 'retry-' + theme);
    assert.ok(contrast > 80, theme + ' painted range ' + contrast);
    await clickSteady(page, `document.querySelector('${retry}')`, tap);
    assert.equal(await page.eval('retries'), theme === 'light' ? 1 : 2);
    assert.equal(await page.eval(`document.querySelector('${heading} .computer-fold').ariaExpanded`), 'true', 'retry leaves the computer expanded');
  }
});

for (const stale of [true, false]) test('the filter shows the ' + (stale ? 'stale reading' : 'refusal') + ' above its choices', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 360 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const press = controlsOf(page, phone);
    await page.eval("import('/js/ui/tip.js').then(m => m.installClipTips('.tip-text'))");
    await press(phone ? '.workspace-heading .computer-filter' : '#group-sidebar .computer-filter');
    await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
      const link = pageComputers.link('first');
      link.readStatus = () => link.status;
      link.setStatus(${stale} ? { state: 'ready', stale: true } : { state: 'blocked', reason: 'permissions' });
    })`);
    await press('.menu:popover-open .menu-choice ' + (stale ? '.lat' : '.computer-state[data-tip]'));
    const tip = '.text-tip:not([hidden])';
    await page.until(`document.querySelector('${tip}')?.innerText.includes('${stale ? 'Latency is out of date' : 'Open Deskway'}')`, 'explanation');
    await settle(page);
    await capture(page, 'filter-' + stale + '-' + phone);
    assert.ok(await page.eval(`(() => {
      const tip = document.querySelector('${tip}');
      tip.style.pointerEvents = 'auto';
      const { left, top, right, bottom } = tip.getBoundingClientRect();
      return [left + 8, (left + right) / 2, right - 8].every(x =>
        document.elementFromPoint(x, (top + bottom) / 2) === tip);
    })()`), 'the tip is foremost across its width');
    assert.ok((await paintedContrast(page, [tip]))[0] > 80);
    const keyboard = keyboardOf(page);
    await keyboard.key('Escape');
    await settle(page);
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.menu:popover-open, .text-tip:popover-open')].map(el => el.innerText)"), []);
  }
});

test('sidebar device labels keep one width and expose the full status on hover', { timeout: 90000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  const row = '.side-row[data-computer=first]';
  for (const lang of LANGS) {
    await loadTerminalTool(lang);
    await page.until(visible(row), 'computer heading');
    await hover(page, [2, 2]);
    const result = await page.eval(`(async () => {
      const { state, setDevices } = await import('/js/frames/app/state.js');
      const { workspaceStatus } = await import('/js/session/workspace-state.js');
      const { computerState } = await import('/js/ui/computer-status.js');
      (await import('/js/ui/tip.js')).installClipTips('.tip-text');
      const { pageComputers } = await import('/js/session/computers.js');
      setDevices(state.devices.map(d => d.id === 'first' ? { ...d, name: 'Long computer name '.repeat(6) } : d));
      const link = pageComputers.link('first');
      link.readStatus = () => link.status;
      const el = document.querySelector('${row}');
      const sizes = new Set(), failures = [];
      for (const [input] of ${lit(states)}) {
        const status = workspaceStatus({ device: { online: true }, running: true, connection: 'active', access: {}, ...input });
        link.setStatus(status);
        const end = el.querySelector('.side-state');
        const text = end.querySelector('.computer-state');
        const box = end.getBoundingClientRect();
        sizes.add([box.x, box.width, el.offsetHeight, el.querySelector('.side-name').clientWidth].join());
        if (!text) continue;
        if ((document.documentElement.lang.startsWith('zh') && [...text.textContent].length !== 2)
          || text.lastElementChild.scrollWidth > text.lastElementChild.clientWidth + 1
          || (status.state !== 'offline' && status.state !== 'ready' && text.dataset.tip !== computerState(status))) {
          failures.push([status, text.textContent, text.dataset.tip]);
        }
      }
      link.setStatus({ state: 'locked' });
      return { sizes: [...sizes], failures, full: computerState(link.status) };
    })()`);
    assert.deepEqual(result.failures, [], lang);
    assert.equal(result.sizes.length, 1, lang + ' ' + result.sizes);
    await hover(page, row + ' .computer-state');
    await page.until(`document.querySelector('#clip-tip:not([hidden])')?.textContent === ${lit(result.full)}`, lang + ' full lock status', 2000);
    if (lang === 'zh-Hans') await capture(page, 'sidebar-locked');
  }
});

test('computer actions borrow space from a long name while the signal stays at the edge', { timeout: 180000 }, t =>
  workspaceModes(t, async ({ page, mode, phone }) => {
    await page.eval(`(async () => {
      const { setDevices, state } = await import('/js/frames/app/state.js');
      setDevices(state.devices.map(d => d.id === 'first' ? { ...d, name: 'Developer Workstation '.repeat(5) } : d));
      const link = (await import('/js/session/computers.js')).pageComputers.link('first');
      link.readStatus = () => link.status;
      link.setStatus({ state: 'ready', kept: true, rtt: 123, bars: 4 });
    })()`);
    const row = phone ? '.terminal-portrait-computer > .computer-row' : '.side-row[data-computer=first]';
    await page.until(visible(row + ' .kept-mark'), 'kept signal');
    const measure = () => page.eval(`(() => {
      const el = document.querySelector('${row}');
      const signal = el.querySelector('.signal').getBoundingClientRect();
      return [el.querySelector('.side-name').getBoundingClientRect().width, signal.x,
        el.querySelectorAll('.lat-ms').length, el.querySelector('.lat').ariaLabel.includes('123'),
        el.querySelector('.lat').contains(document.elementFromPoint(signal.x + 4, signal.y + 4))];
    })()`);
    await hover(page, [2, 2]);
    const before = await measure();
    await hover(page, row);
    await settle(page);
    const after = await measure();
    assert.deepEqual(after.slice(1), before.slice(1), mode);
    assert.ok(after[0] >= 85 && (phone ? after[0] === before[0] : after[0] < before[0]), mode + ' ' + [before, after]);
    assert.deepEqual(before.slice(2), [0, true, true]);
    await capture(page, 'long-name-' + mode);
  }, { languages: LANGS }));
