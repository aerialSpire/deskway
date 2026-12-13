import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, touch, touchDrag, keyboardOf } from '../browser-input.mjs';
import { openRelayComputer } from '../e2e/relay.test.mjs';
import { centre, tap } from '../e2e/harness.mjs';
import { capture, settle, clickSteady, emulateTitleBar, insets, paintedContrast, launch } from './harness.mjs';

const visible = selector => '!!document.querySelector(' + JSON.stringify(selector) + ')?.getClientRects().length';

test('computer states and workspace controls in both layouts, themes and windows', { timeout: 180000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const portrait of [false, true]) for (const overlay of [false, true]) for (const theme of ['light', 'dark']) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.metrics(...(portrait ? [390, 844] : [1280, 800]), portrait, 1);
    await loadTerminalTool('en', { portrait });
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    const mode = [portrait ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-');
    for (const [tool, selector] of [
      ['terminal', portrait ? '.terminal-portrait-computer-title small' : '.side-row[data-computer="first"] .side-state'],
      ['desktop', '.screen-wall [data-computer="first"] small'],
      ['files', '.drives [data-computer="first"] small'],
      ['ai', '.ai-control[data-computer="first"] small'],
    ]) {
      await page.eval(`import('/js/frames/workspace/open.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: '${tool}' }))`);
      await page.until(visible(selector), mode + ' ' + tool);
      await page.eval('document.fonts.ready.then(() => true)');
      if (tool === 'terminal' && !portrait) {
        await page.until(visible('.pane.focused .pane-title'), 'pane title');
        assert.ok(await page.eval("!!document.querySelector('.tab[aria-selected=true]')?.getAttribute('aria-description')?.includes(' · ')"), mode);
        const offsets = await page.eval(`(() => {
          const label = document.querySelector('.pane.focused .pane-label');
          const middle = el => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; };
          const close = label.querySelector('[data-pane-action=close_pane]').getBoundingClientRect();
          const box = label.getBoundingClientRect();
          return [box.right - close.right - (close.top - box.top),
            ...[...label.querySelectorAll('[data-pane-action]')].filter(b => b.offsetWidth)
              .map(b => middle(b) - middle(label.querySelector('.pane-title')))];
        })()`);
        assert.ok(offsets.every(n => Math.abs(n) < .5), mode + ' pane offsets ' + offsets);
      }
      if (tool === 'terminal' && portrait) {
        const gaps = await page.eval(`(() => {
          const [first, next] = document.querySelectorAll('.terminal-portrait-computer');
          const [a, b] = first.querySelectorAll(':scope > section');
          const rect = el => el.getBoundingClientRect();
          const label = group => rect(group.querySelector('.terminal-portrait-group bdi'));
          return [rect(first).top - rect(first.parentElement).top,
            rect(a.querySelector('.list')).top - label(a).bottom,
            label(b).top - rect(a).bottom, rect(next).top - rect(first).bottom];
        })()`);
        const [top, heading, group, computer] = gaps;
        assert.ok(top >= heading && heading <= group && group <= computer, mode + ' gaps ' + gaps);
      }
      await capture(page, 'state-' + mode + '-' + tool);
      if (overlay || theme === 'dark') continue;
      const failures = await page.eval(`(async () => {
        const { pageComputers: source } = await import('/js/session/computers.js');
        const { t } = await import('/js/core/i18n.js');
        const { computerItem, computerTag, labelComputerTag } = await import('/js/ui/terminal/picker.js');
        const { statusLine } = await import('/js/pages/common.js');
        const link = source.link('first'), original = link.status, failures = [];
        for (const [status, key] of [
          [{ state: 'offline' }, 'status.offline'], [{ state: 'idle' }, 'status.idle'],
          [{ state: 'connecting' }, 'route.connecting'], [{ state: 'reconnecting' }, 'route.reconnecting'],
          [{ state: 'locked' }, 'workspace.locked'], [{ state: 'locked', account: 'user' }, 'workspace.locked'],
          [{ state: 'blocked', reason: 'old' }, 'update.required'], [{ state: 'blocked', reason: 'auth' }, 'status.signInNeeded'],
          [{ state: 'blocked', reason: 'permissions' }, 'session.permissionsText'],
          [{ state: 'failed' }, 'session.cantConnect'], [{ state: 'ready' }, 'route.connected'],
          [{ state: 'ready', rtt: 12, bars: 4 }], [{ state: 'ready', stale: true }], [{ state: 'ready', kept: true }],
        ]) {
          link.setStatus(status);
          const computer = source.computers.find(c => c.id === 'first');
          const tag = computerTag();
          labelComputerTag(tag, computer);
          if (key && !tag.title.includes(t(key))) failures.push(['tag', key, tag.title]);
          const places = { heading: document.querySelector('${selector}'), card: statusLine(computer, () => {}),
            detail: statusLine(computer), choice: computerItem((name, run, options) => {
              const slot = document.createElement('small');
              options.side(slot);
              return slot;
            }, computer) };
          for (const [place, el] of Object.entries(places)) {
            if (key ? !el?.textContent.includes(t(key)) && el?.querySelector('[data-tip]')?.dataset.tip !== t(key) : !el?.querySelector('.lat[role="button"]'))
              failures.push([place, key || status, el?.textContent]);
          }
        }
        link.setStatus(original);
        return failures;
      })()`);
      assert.deepEqual(failures, [], mode + ' ' + tool + ' ' + JSON.stringify(failures));
    }
    await page.eval(`import('/js/frames/workspace/page.js').then(m =>
      m.openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
    const bar = '.view-card .files-bar';
    await page.until(visible('.view-card .files-row'), 'folder contents');
    assert.equal(await page.eval("!!document.querySelector('.app-bar .files-path, .app-bar .files-menu')"), false);
    for (const part of ['.files-path', '[aria-label=Upload]', '[aria-label=Search]', '[aria-label=Refresh]', '[aria-label="File list zoom"]'])
      assert.ok(await page.eval(visible(bar + ' ' + part)), mode + ' ' + part);
    await page.eval('new Promise(requestAnimationFrame)');
    const marks = await page.eval(`['folder', 'file'].map(kind => {
      const icon = document.querySelector('.view-card .files-icon.' + kind);
      const svg = icon.querySelector('svg'), box = svg.getBBox(), unit = svg.getScreenCTM().a;
      return (Math.max(box.width, box.height) + parseFloat(getComputedStyle(svg).strokeWidth)) * unit / icon.offsetWidth;
    })`);
    assert.ok(marks.every(size => size >= .95 && size <= 1.01), mode + ' marks ' + marks);
    await capture(page, 'folder-' + mode);
    const press = portrait ? tap : click;
    await press(page, await centre(page, bar + ' [aria-label="File list zoom"]'));
    await clickSteady(page, "[...document.querySelectorAll('.menu:popover-open .menu-item')].find(el => el.textContent === '125%')", press);
    await page.until("getComputedStyle(document.querySelector('.view-card .files-list')).zoom === '1.25'", 'zoom file rows');
    await press(page, await centre(page, bar + ' [aria-label=Search]'));
    await page.until(visible('.view-card .files-search'), 'search in the folder');
    await page.eval(`(() => {
      const dialog = document.querySelector('#confirm');
      dialog.querySelector('#question').textContent = 'End terminal?';
      const action = dialog.querySelector('#confirm-action');
      action.className = 'btn primary danger';
      action.textContent = 'End';
      dialog.showModal();
    })()`);
    assert.equal(await page.eval("new Set([...document.querySelectorAll('#confirm .dialog-actions button')].map(b => b.offsetHeight)).size"), 1);
    assert.equal(await page.eval("document.querySelector('#confirm-action').offsetHeight"), 32);
    await page.eval("Promise.all(document.querySelector('#confirm').getAnimations().map(a => a.finished)).then(() => true)");
    await capture(page, 'answers-' + mode);
    await page.eval("document.querySelector('#confirm').close()");
    await page.eval("import('/js/frames/workspace/open.js').then(m => m.openSettings())");
    await page.until(visible('[data-page=settings] #shortcuts .setting-row span'), 'shortcut settings');
    await page.eval('new Promise(requestAnimationFrame)');
    const edges = await page.eval(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const button = rect('#restore'), card = rect('#shortcuts .list');
      document.querySelector('#restore').scrollIntoView({ block: 'center' });
      return [button.bottom < card.top, button.right - card.right,
        rect('#shortcuts h3').left + parseFloat(getComputedStyle(document.querySelector('#shortcuts h3')).paddingLeft)
        - rect('#shortcuts .setting-row span').left];
    })()`);
    assert.deepEqual(edges, [true, 0, 0], mode);
    await capture(page, 'settings-' + mode);
    await clear();
  }
});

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
      ['terminal', phone ? '.terminal-portrait-computer-title' : '.side-row[data-computer=first]', '.lat'],
      ['desktop', '.screen-wall [data-computer=first]', '.card-open'],
      ['ai', '.ai-control[data-computer=first]', '.switch'],
      ['files', '.drives [data-computer=first]', '.drive-name'],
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
        await clickSteady(page, "document.querySelector('.terminal-portrait-computer-title .computer-state[data-tip]')", tap);
        await page.until("document.querySelector('#clip-tip:not([hidden])')?.textContent.includes('Open Deskway')", 'permission details');
      }
      await page.eval(`reading(12); window.targetControl = document.querySelector('${target}');
        targetControl.focus(); window.hits = 0;
        targetControl.addEventListener('click', e => { hits++; e.stopImmediatePropagation(); e.preventDefault(); }, { capture: true, once: true })`);
      await clickSteady(page, 'targetControl', async (p, [x, y]) => {
        const point = type => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
        if (phone) await touch(p, 'touchStart', [[x, y]]);
        else await point('mousePressed');
        await p.eval('reading(37)');
        if (phone) await touch(p, 'touchEnd', []);
        else await point('mouseReleased');
      });
      assert.ok(await page.eval('targetControl.isConnected && targetControl === document.activeElement'), target);
      assert.ok(await page.eval(`document.querySelector('${root} .lat-ms').textContent.includes('37')`), 'reading updated in ' + tool);
      await page.until('hits === 1', target + ' activated once', 3000);
      await page.eval('reading(125)');
      await capture(page, 'long-' + tool + '-' + (phone ? 'phone' : 'wide'));
    }
  }
});

test('Restore defaults resets the recorded binding and keeps the selected text size', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  const open = async () => {
    await clickSteady(page, "document.querySelector('.app-bar-settings')");
    await page.until(visible('#restore'), 'shortcuts');
  };
  await open();
  const press = async selector => {
    const find = `document.querySelector('${selector}')`;
    await page.eval(find + ".scrollIntoView({ block: 'center' })");
    await clickSteady(page, find);
  };
  const values = () => page.eval("[document.querySelector('#shortcuts button').textContent, document.querySelector('#settings .stepper output').value]");
  const [binding, size] = await values();
  await press('#settings .stepper button:last-child');
  await press('#shortcuts button');
  const keyboard = keyboardOf(page);
  await keyboard.press('ControlLeft', true);
  await keyboard.press('KeyQ', true, { windowsVirtualKeyCode: 81 });
  await keyboard.press('KeyQ', false, { windowsVirtualKeyCode: 81 });
  await keyboard.press('ControlLeft', false);
  const larger = String(Number(size) + 1);
  assert.deepEqual(await values(), ['Ctrl+Q', larger]);
  await capture(page, 'custom-binding');
  await press('#restore');
  await press('[data-page=settings] .title-back');
  await page.until(visible('.pane.focused'), 'workspace');
  await open();
  assert.deepEqual(await values(), [binding, larger]);
  await page.eval("document.querySelector('#restore').scrollIntoView({ block: 'center' })");
  await capture(page, 'restored-binding');
});

test('a blocked workspace module offers a fresh document from Settings', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 800, true, 1);
  await loadControllerWindows();
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['*/js/frames/workspace/page.js*'] });
  await page.eval("window.faults = []; addEventListener('unhandledrejection', e => faults.push(String(e.reason)))");
  const settings = () => clickSteady(page, "document.querySelector('.app-bar-settings')", tap);
  await settings();
  const retry = '[data-page=settings] .empty-actions button';
  await page.until(`faults.length || ${visible(retry)}`, 'module failure');
  assert.deepEqual(await page.eval('faults'), []);
  assert.ok(await page.eval("document.querySelector('#app').innerText.includes('Couldn’t download Deskway.')"));
  await capture(page, 'settings-import');
  await page.send('Network.setBlockedURLs', { urls: [] });
  await clickSteady(page, `document.querySelector('${retry}')`, tap);
  await page.until("!window.faults && !!window.controllerShell", 'fresh document');
  if (await page.eval("!!document.querySelector('[data-page=list]')")) await settings();
  await page.until(visible('#restore'), 'settings recovered');
});

test('Files keeps toolbar positions and a working signal through manager changes and zoom in the card and layer', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) for (const layer of [false, true]) {
    await page.metrics(phone ? 360 : 980, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'terminal' }))");
    const press = expression => clickSteady(page, expression, phone ? tap : click);
    await page.until(visible(phone ? '.terminal-portrait-row' : '.pane.focused'), 'terminal');
    await page.eval('controllerShell.holdManager()');
    if (layer) await openFilesLayer(page, phone);
    else await page.eval(`import('/js/frames/workspace/page.js').then(m =>
      m.openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))`);
    const bar = (layer ? '.workspace-layer' : '.view-card') + ' .files-bar';
    await page.until(visible(bar), bar);
    const positions = async disabled => {
      await settle(page);
      const controls = await page.eval(`['Search','Upload','Refresh','File list zoom'].map(label => {
        const button = document.querySelector('${bar} [aria-label="' + label + '"]');
        const { x, y, width, height } = button.getBoundingClientRect();
        return [button.disabled, x, y, width, height];
      })`);
      assert.deepEqual(controls.map(c => c[0]), [disabled, disabled, disabled, false]);
      assert.ok(controls.every(c => c[3] > 0));
      return controls.map(c => c.slice(1));
    };
    const initial = await positions(true);
    await page.eval('controllerShell.resumeManager()');
    await page.until(visible(bar + ' [aria-label=Search]:enabled'), 'folder ready');
    assert.deepEqual(await positions(false), initial);
    await press(`document.querySelector('${bar} [aria-label="File list zoom"]')`);
    await press("[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent === '75%')");
    await page.until(`document.querySelector('${bar} [aria-label="File list zoom"]').textContent === '75%'`, 'zoom');
    assert.deepEqual(await positions(false), initial);
    await capture(page, 'zoom-' + (layer ? 'layer' : 'card') + '-' + (phone ? 'phone' : 'wide'));
    await press(`document.querySelector('${bar} .files-zoom')`);
    await press("[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent === '150%')");
    await settle(page);
    assert.deepEqual(await positions(false), initial);
    const list = bar.replace('.files-bar', '.files-list');
    assert.ok(await page.eval(`(() => {
      const list = document.querySelector('${list}');
      return list.scrollWidth <= list.clientWidth && [...list.querySelectorAll('.files-meta')].every(meta =>
        meta.scrollWidth <= meta.clientWidth + 1 && meta.getBoundingClientRect().right <= list.getBoundingClientRect().right);
    })()`), list + ' fits at 150%');
    await press(`document.querySelector('${list} .files-row .dropdown button')`);
    await page.until(`!!document.querySelector('${list} .menu:not([hidden]) .menu-item')?.offsetWidth`, 'row menu');
    await settle(page);
    assert.ok(await page.eval(`(() => {
      const menu = document.querySelector('${list} .menu:not([hidden])');
      const { left, top, right, bottom } = menu.getBoundingClientRect();
      return left >= 0 && top >= 0 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
    })()`), 'row actions within viewport');
    await capture(page, 'actions-' + (layer ? 'layer' : 'card') + '-' + (phone ? 'phone' : 'wide'));
    await press(`document.querySelector('${list} .files-row .dropdown button')`);
    if (phone) {
      const signal = (layer ? '.layer-bar' : '.workspace-heading') + ' .connection-status';
      await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
        window.link = pageComputers.link('first');
        link.readStatus = () => link.status;
        link.setStatus({ state: 'ready', stale: true });
      })`);
      const control = `document.querySelector('${signal}')`;
      assert.deepEqual(await page.eval(`[${control}.ariaLabel, ${control}.disabled]`), ['Latency is out of date', false]);
      await press(control);
      await page.until("document.querySelector('.text-tip:not([hidden])')?.textContent === 'Latency is out of date'", 'last reading', 3000);
      await capture(page, layer ? 'stale-layer' : 'stale-folder');
      await page.eval("link.setStatus({ state: 'ready', rtt: 20 })");
      await press(control);
      await page.until(visible('.connection-panel'), 'live compact signal', 3000);
    }
    await page.eval('controllerShell.holdManager()');
    assert.deepEqual(await positions(true), initial);
  }
});

test('headings sit closer to their lists than groups and computers do', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const check = async (where, ...levels) => {
      await settle(page);
      const gaps = await page.eval(`(() => {
        const gap = (a, b) => {
          const first = a.getBoundingClientRect(), second = b.getBoundingClientRect();
          return first.top === second.top ? second.left - first.right : second.top - first.bottom;
        };
        return ${JSON.stringify(levels)}.map(selector => [...document.querySelectorAll(selector)]
          .filter(el => el.offsetHeight && el.previousElementSibling?.offsetHeight)
          .map(el => gap(el.previousElementSibling, el)));
      })()`);
      const diagnostic = where + ' ' + JSON.stringify(gaps);
      assert.ok(gaps.every((values, i) => values.length && Math.min(...values) >= (i ? Math.max(...gaps[i - 1]) : 0)), diagnostic);
      assert.ok(Math.min(...gaps.at(-1)) > 0, diagnostic);
    };
    const open = tool => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
    await open('terminal');
    const fold = phone ? '.terminal-portrait-disclosure' : '.group-sidebar-toggle';
    await page.until(visible(fold), 'populated groups');
    const terminal = () => phone
      ? check('portrait', '.terminal-portrait-group + .list', '.terminal-portrait-computer > section + section', '.terminal-portrait-computer + section')
      : check('sidebar', '.group-sidebar-header + .group-sidebar-body', '#group-sidebar-list > section + section', '#group-sidebar-list > section + .side-row');
    await terminal();
    await clickSteady(page, `document.querySelector('${fold}')`, phone ? tap : click);
    await page.until(`document.querySelector('${fold}').ariaExpanded === 'false'`, 'folded group');
    await terminal();
    await capture(page, phone ? 'fold-phone' : 'fold-wide');
    await open('files');
    await page.until(visible('.drive-name'), 'drives');
    await check('drives', '.drives .drive-row + .drive-row', '.drives .tool-page-heading + .drive-row', '.drives > section + section');
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) => {
      const displays = Array.from({ length: 5 }, (_, x) => ({ id: String(x), w: 800, h: 600, x, y: 0 }));
      setDevices(state.devices.map(d => d.id === 'first' ? { ...d, displays } : d));
    })`);
    await open('desktop');
    await check('wall', '.screen-wall .tool-page-heading + .screens', '.screens .card + .card', '.screen-wall > section + section');
    await capture(page, phone ? 'wall-phone' : 'wall-wide');
    await open('ai');
    await check('permissions', '.ai-control .tool-page-heading + .list', '.ai-control + .ai-control', '.ai-page > .ai-permissions');
    await page.eval("import('/js/frames/workspace/open.js').then(m => m.openSettings())");
    await page.until(visible('#restore'), 'settings');
    await check('settings', '#shortcuts h3 + .list', '#shortcuts > section + section', '.settings-sections > :last-child');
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

test('relay setup opens a computer already kept connected', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await loadControllerWindows();
  await page.until("import('/js/session/computers.js').then(({ pageComputers }) => pageComputers.link('first').status.state === 'ready')", 'ready');
  await openRelayComputer(page);
  assert.equal(await page.eval("import('/js/frames/app/state.js').then(({ state }) => state.deviceId)"), 'first');
});

async function openFilesLayer(page, phone) {
  const more = phone ? '.terminal-portrait-row .dropdown > button' : '.pane.focused [data-pane-action=pane_more]';
  await clickSteady(page, `document.querySelector('${more}')`, phone ? tap : click);
  const item = "[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent.includes('View files'))";
  await page.eval(item + ".scrollIntoView({ block: 'nearest' })");
  await clickSteady(page, item, phone ? tap : click);
}

async function openFolder(page) {
  await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'open', tool: 'files', computer: 'first', at: [btoa('projects')] }))");
  await page.until(visible('.view-card .files-row'), 'folder rows');
}

for (const layer of [false, true]) test('search and Transfers in the Files ' + (layer ? 'layer' : 'card'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [true, false]) for (const theme of ['light', 'dark']) {
    await page.metrics(phone ? 390 : 1280, 844, phone, 1);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await loadTerminalTool('en', { portrait: phone });
    if (layer) await openFilesLayer(page, phone);
    else await openFolder(page);
    const root = layer ? '.workspace-layer ' : '.view-card ';
    await page.until(visible(root + '.files-row'), 'listing');
    const press = selector => clickSteady(page, `document.querySelector('${selector}')`, phone ? tap : click);
    const search = root + '.files-bar [aria-label=Search]';
    await press(search);
    await page.send('Input.insertText', { text: 'draft' });
    await page.until(visible('.transfer-list .x-name'), 'running search');
    await settle(page);
    assert.ok(!await page.eval(visible(root + '.files-foot')), 'no folder count during search');
    const toggle = '.transfer-list > button';
    const [x, y] = await centre(page, toggle);
    assert.ok(await page.eval(`document.querySelector('${toggle}').contains(document.elementFromPoint(${x}, ${y}))`), 'Transfers reachable');
    assert.ok((await paintedContrast(page, [toggle]))[0] > 80, 'Transfers legible');
    await press(toggle);
    await page.until(visible('.transfer-list.expanded'), 'Transfers expanded', 3000);
    assert.ok(await page.eval(visible(root + '.files-search')));
    await capture(page, ['transfers', layer, phone, theme].join('-'));
    await press(toggle);
    await press(root + '.files-search button');
    await page.until(visible(root + '.files-row'), 'folder after cancellation');
    await press(search);
    assert.equal(await page.eval(`document.querySelector('${root}.files-search input').value`), '');
  }
});

for (const layer of [false, true]) test('scroll to Restore default columns in the Files ' + (layer ? 'layer' : 'card'), async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    // The layer starts higher than the card. Use a shorter phone so both need to scroll.
    await page.metrics(phone ? 390 : 980, phone ? (layer ? 740 : 844) : 620, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await page.eval("localStorage.setItem('deskway.files.columns', JSON.stringify({ shown: ['name', 'created'] }))");
    if (layer) await openFilesLayer(page, phone);
    else await openFolder(page);
    const root = layer ? '.workspace-layer' : '.view-card';
    await page.until(visible(root + ' .files-row'), 'folder');
    const press = selector => clickSteady(page, `document.querySelector('${root} .files-menu ${selector}')`, phone ? tap : click);
    await press('button');
    await settle(page);
    const menu = `document.querySelector('${root} .files-menu .menu')`;
    const [x, top, bottom] = await page.eval(`(() => {
      const r = ${menu}.getBoundingClientRect();
      return [r.left + r.width / 2, r.top, Math.min(r.bottom, innerHeight)];
    })()`);
    if (phone) await touchDrag(page, [x, bottom - 40], [x, top + 40]);
    else await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: (top + bottom) / 2, deltaX: 0, deltaY: 1000 });
    await page.until(`${menu}.scrollTop > 0 && ${menu}.scrollTop + ${menu}.clientHeight >= ${menu}.scrollHeight - 1`, 'scrolled to last action', 3000);
    assert.equal(await page.eval(`${menu}.lastElementChild.innerText`), 'Restore default columns');
    await capture(page, 'restore-' + layer + '-' + phone);
    await press('.menu-item:last-child');
    await page.until(`${menu}.hidden`, 'menu closed');
    assert.deepEqual(await page.eval("JSON.parse(localStorage.getItem('deskway.files.columns')).shown"), ['name', 'modified', 'type', 'size']);
  }
});

test('adding a column stacks the rows when the grid no longer fits', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(980, 844);
  await loadTerminalTool();
  await openFolder(page);
  const header = '.view-card .files-list .table-head';
  await page.until(visible(header), 'default columns fit');
  const created = "[...document.querySelectorAll('.view-card .files-menu .menu-item')].find(b => b.textContent === 'Created')";
  for (const stacked of [true, false]) {
    await clickSteady(page, "document.querySelector('.view-card .files-menu > button')");
    await clickSteady(page, created);
    await page.until((stacked ? '!' : '') + visible(header), stacked ? 'metadata below names' : 'table restored', 3000);
    await settle(page);
    await capture(page, 'columns-' + (stacked ? 'stacked' : 'table'));
    await clickSteady(page, "document.querySelector('.view-card .files-row .dropdown button')");
    await page.until(visible('.view-card .files-row .menu:not([hidden]) .menu-item'), 'entry actions');
    await clickSteady(page, "document.querySelector('.view-card .files-row .dropdown button')");
  }
});

test('column edges follow a viewport drag at each file zoom', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1680, 780, false, 1);
  await loadTerminalTool();
  await openFolder(page);
  for (const size of [100, 75, 150]) {
    await clickSteady(page, "document.querySelector('.view-card .files-zoom')");
    await clickSteady(page, `[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent === '${size}%')`);
    await settle(page);
    const edge = '.view-card .files-list .column-edge';
    const [x, y] = await centre(page, edge);
    for (const type of ['mousePressed', 'mouseMoved', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x: type === 'mousePressed' ? x : x - 40, y,
        button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    }
    await settle(page);
    const moved = x - (await centre(page, edge))[0];
    assert.ok(Math.abs(moved - 40) <= 1, size + '% moved ' + moved);
    await capture(page, 'divider-' + size);
  }
});

test('upload reports a disconnect while choosing files and allows another attempt', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 360 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    await openFolder(page);
    await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
    await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
      window.transfers = pageComputers.link('first').channel.filesClient.uploads;
      window.pick = document.querySelector('.view-card input[type=file]:not([webkitdirectory])');
      window.opened = 0;
      pick.addEventListener('click', () => opened++);
      window.choose = selected => {
        const list = new DataTransfer();
        if (selected) list.items.add(new File(['test'], 'example.txt'));
        pick.files = list.files;
        pick.dispatchEvent(new Event('change', { bubbles: true }));
      };
    })`);
    const upload = async count => {
      for (const suffix of ['', ' + .menu .menu-item']) {
        await clickSteady(page, `document.querySelector('.view-card [aria-label=Upload]${suffix}')`, phone ? tap : click);
      }
      await page.until('opened === ' + count, 'picker opens');
    };
    await upload(1);
    await page.eval('choose(false)');
    assert.ok(await page.eval("!document.querySelector('.toast')"));
    await upload(2);
    await page.eval("Object.defineProperty(transfers, 'ready', { value: false, writable: true }); transfers.update(); choose(true)");
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) => !transfers.jobs.length &&
      document.querySelector('.toast')?.textContent === t('files.uploadInterrupted'))`));
    await capture(page, 'upload-' + (phone ? 'phone' : 'wide'));
    await page.eval('transfers.ready = true; transfers.update()');
    await upload(3);
    await page.eval('choose(true)');
    await page.until('transfers.jobs.length === 1', 'retry queues the file');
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
    if (filter) await clickSteady(page, phone ? "document.querySelector('.workspace-heading .heading-end .dropdown > button')"
      : "document.querySelector('.side-filter-button')", phone ? tap : click);
    const root = filter ? '.menu:popover-open' : '.side-row[data-computer=first]';
    await page.eval(`window.signal = document.querySelector('${root} .lat'); signal.focus()`);
    if (filter) {
      await page.eval(`window.choice = signal.closest('.menu-choice').querySelector('.menu-item');
        choice.focus(); link.setStatus({ state: 'ready', rtt: 16, bars: 4 })`);
      assert.ok(await page.eval('choice === document.activeElement && choice.isConnected'));
      const keyboard = keyboardOf(page);
      for (const down of [true, false]) await keyboard.press('Tab', down);
      assert.ok(await page.eval("signal === document.activeElement && !choice.contains(signal)"));
      await page.eval("link.setStatus({ state: 'ready', rtt: 12, bars: 4 })");
    }
    await settle(page);
    const [x, y] = await centre(page, root + ' .lat .signal');
    const point = type => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    if (phone) await touch(page, 'touchStart', [[x, y]]);
    else await point('mousePressed');
    await page.eval(filter ? "link.setStatus({ state: 'ready', rtt: 37, bars: 4 })" : "link.setStatus({ state: 'ready', kept: true })");
    if (phone) await touch(page, 'touchEnd', []);
    else await point('mouseReleased');
    assert.ok(await page.eval('signal.isConnected && signal === document.activeElement'), 'signal keeps focus');
    await page.until(visible('.connection-panel .connection-details'), 'panel for Workstation', 3000);
    assert.ok(await page.eval("signal.ariaExpanded === 'true' && !signal.closest('button')"));
    await capture(page, 'press-' + (filter ? phone ? 'phone' : 'wide' : 'kept'));
    if (filter) {
      const keyboard = keyboardOf(page);
      const escape = async () => { for (const down of [true, false]) await keyboard.press('Escape', down); };
      await escape();
      assert.ok(await page.eval(`signal === document.activeElement && signal.ariaExpanded === 'false'
        && !document.querySelector('.connection-panel') && signal.closest('.menu:popover-open') !== null`));
      await page.eval("link.setStatus({ state: 'ready', kept: true })");
      await clickSteady(page, "document.querySelector('.menu:popover-open .lat')", phone ? tap : click);
      await page.until(visible('.connection-panel'), 'kept connection');
      await page.eval("link.setStatus({ state: 'ready' })");
      await settle(page);
      assert.ok(await page.eval(`!signal.isConnected && signal.ariaExpanded === 'false'
        && !document.querySelector('.connection-panel') && choice === document.activeElement`), 'lost signal returns focus to its choice');
      await escape();
      assert.ok(!await page.eval("!!document.querySelector('.menu:popover-open')"));
    }
    await page.eval("link.setStatus({ state: 'idle' })");
    await page.until("!document.querySelector('.connection-panel')", 'ending Workstation closes its own panel', 3000);
  }
});

test('terminal tags describe each ready reading', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  for (const lang of ['en', 'zh-Hans', 'zh-Hant']) {
    await loadTerminalTool(lang);
    await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
      window.link = pageComputers.link('first');
      link.readStatus = () => link.status;
    })`);
    const labels = new Set();
    for (const variant of [{}, { stale: true }, { kept: true }, { rtt: 12, bars: 4 }, { kept: true, rtt: 12, bars: 4 }]) {
      await page.eval(`link.setStatus({ state: 'ready', ...${JSON.stringify(variant)} })`);
      await settle(page);
      const [signal, tab, pane] = await page.eval(`import('/js/core/i18n.js').then(({ t }) => [
        document.querySelector('.side-row[data-computer=first] .lat')?.ariaLabel ?? t('route.connected'),
        document.querySelector('.tab[aria-selected=true]').getAttribute('aria-description'),
        document.querySelector('.pane.focused .pane-computer').title])`);
      assert.deepEqual([tab, pane], Array(2).fill('Workstation · ' + signal));
      labels.add(tab);
    }
    assert.equal(labels.size, 5);
    await capture(page, 'tags-' + lang);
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

test('the last column opens a usable point menu at every file zoom', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1480, 780, false, 1);
  await loadTerminalTool();
  await openFolder(page);
  for (const size of [100, 75, 150]) {
    await clickSteady(page, "document.querySelector('.view-card .files-zoom')");
    await clickSteady(page, `[...document.querySelectorAll('.menu:popover-open .menu-item')].find(b => b.textContent === '${size}%')`);
    await settle(page);
    const point = await centre(page, '.view-card .files-list .column[data-column=size]');
    await click(page, point, 'right');
    await page.until(visible('.point-menu:popover-open'), 'column choices');
    const bounds = await page.eval(`(() => {
      const { left, top, right, bottom } = document.querySelector('.point-menu:popover-open').getBoundingClientRect();
      return [left, top, right, bottom];
    })()`);
    const [left, top, right, bottom] = bounds;
    assert.ok(left >= 0 && right <= 1481 && bottom <= 781 && left <= point[0] + 1 && right >= point[0] - 1
      && Math.abs(top - point[1]) <= 1, size + '% ' + bounds);
    await capture(page, 'column-' + size);
    await clickSteady(page, "[...document.querySelectorAll('.point-menu:popover-open .menu-item')].find(b => b.textContent === 'Created')");
    assert.equal(await page.eval("!!document.querySelector('.view-card .column[data-column=created]')"), size !== 75);
  }
});

test('changing language keeps the open folder, input and terminal', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 390 : 1480, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const press = selector => clickSteady(page, `document.querySelector('${selector}')`, phone ? tap : click);
    if (phone) await press('.terminal-portrait-row .list-row');
    await page.until(visible('.pane.focused .xterm'), 'live terminal');
    await page.eval("window.terminal = document.querySelector('.pane.focused .xterm'); window.channels = controllerShell.terminalChannels");
    if (phone) await press('.terminal-portrait-title .title-back');
    await openFolder(page);
    await press('.view-card .files-bar [aria-label=Search]');
    await page.send('Input.insertText', { text: 'draft' });
    await page.eval("window.field = document.querySelector('.view-card .files-search input')");
    await page.until(visible('.transfer-list .x-name'), 'search in progress');
    const path = () => page.eval(`[...document.querySelectorAll('.view-card .files-path button')].map(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return [x, y, width, height];
    })`);
    await settle(page);
    const bounds = await path();
    for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
      await press('.app-bar-language');
      await press('.menu:popover-open [lang=' + lang + ']');
      await page.until(`document.documentElement.lang === '${lang}'`, lang);
      await settle(page);
      assert.deepEqual(await page.eval(`import('/js/core/i18n.js').then(({ t }) => {
        const bar = document.querySelector('.view-card .files-bar');
        return [bar.innerText.includes(t('files.places')), bar.innerText.includes('projects'),
          bar.querySelector('.files-zoom').ariaLabel === t('files.zoom'), field.ariaLabel === t('files.search'),
          field.isConnected && field.value, controllerShell.terminalChannels === channels];
      })`), [true, true, true, true, 'draft', true], lang);
      assert.deepEqual(await path(), bounds, 'breadcrumb positions in ' + lang);
      await capture(page, 'mounted-' + lang + '-' + phone);
      assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) => {
        const tasks = document.querySelector('.transfer-list');
        return tasks.innerText.includes(t('files.transfer.list', { n: 1 })) && tasks.innerText.includes(t('files.search'))
          && tasks.innerText.includes(t('common.loading')) && document.querySelector('.files-surface [data-state=loading] p').textContent === t('common.loading');
      })`), 'the running search follows the language');
      if (phone) {
        const signal = '.workspace-heading .connection-status';
        const [x, y] = await centre(page, signal);
        assert.ok(await page.eval(`document.querySelector('${signal}').contains(document.elementFromPoint(${x}, ${y}))`), 'transfer leaves the signal reachable');
      }
    }
    await press('.app-bar-settings');
    await page.until(visible('#setting-language-label'), 'language row');
    await press('[aria-labelledby^=setting-language-label]');
    await clickSteady(page, "document.querySelectorAll('.menu:popover-open .menu-item')[1]", phone ? tap : click);
    await page.until("document.documentElement.lang === 'zh-Hans'", 'Settings language');
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      document.querySelector('#restore').innerText === t('terminal.restore') &&
      document.querySelector('[data-page=settings] .title-text').innerText === t('terminal.settings') && controllerShell.terminalChannels === channels)`));
    await press('[data-page=settings] .title-back');
    await page.until(visible('.view-card .files-bar'), 'return to folder');
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      document.querySelector('.view-card .files-zoom').ariaLabel === t('files.zoom') && controllerShell.terminalChannels === channels)`));
    // Portrait parks the terminal outside the DOM until it is selected again.
    await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'terminal' }))");
    if (phone) await press('.terminal-portrait-row .list-row');
    await page.until(visible('.pane.focused .xterm'), 'return to live terminal');
    assert.ok(await page.eval("terminal === document.querySelector('.pane.focused .xterm') && controllerShell.terminalChannels === channels"));
    assert.deepEqual(page.errors, []);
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
  const retry = '.terminal-portrait-computer-title button:not([hidden])';
  for (const theme of ['light', 'dark']) {
    await page.eval(`import('/js/core/appearance.js').then(m => m.browserAppearance().set('${theme}'))`);
    await settle(page);
    const [contrast] = await paintedContrast(page, [retry]);
    await capture(page, 'retry-' + theme);
    assert.ok(contrast > 80, theme + ' painted range ' + contrast);
    await clickSteady(page, `document.querySelector('${retry}')`, tap);
    assert.equal(await page.eval('retries'), theme === 'light' ? 1 : 2);
  }
});

for (const stale of [true, false]) test('the filter shows the ' + (stale ? 'stale reading' : 'refusal') + ' above its choices', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 360 : 1280, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const press = selector => clickSteady(page, `document.querySelector('${selector}')`, phone ? tap : click);
    await page.eval("import('/js/ui/tip.js').then(m => m.installClipTips('.tip-text'))");
    await press(phone ? '.workspace-heading .heading-end .dropdown > button' : '.side-filter-button');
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
    for (const down of [true, false]) await keyboard.press('Escape', down);
    await settle(page);
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.menu:popover-open, .text-tip:popover-open')].map(el => el.innerText)"), []);
  }
});

test('the account layout choice returns keyboard focus to its trigger', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 844);
  await emulateTitleBar(page, { overlay: true });
  await loadTerminalTool('en', { example: 'deferred' });
  await page.until("!!controllerShell.pendingOpen && !!document.querySelector('.pane .terminal-opening')", 'terminal opening');
  await insets(page, { right: 138, height: 40 });
  const keyboard = keyboardOf(page);
  for (const layout of ['portrait', 'landscape']) {
    await clickSteady(page, "document.querySelector('.app-bar-account')");
    const choice = `import('/js/core/i18n.js').then(({ t }) =>
      document.activeElement.innerText === t('terminal.layout.switch.${layout}'))`;
    const count = await page.eval("document.querySelectorAll('.menu:popover-open .menu-item').length");
    for (let i = 0; i < count && !await page.eval(choice); i++) {
      for (const down of [true, false]) await keyboard.press('Tab', down);
    }
    assert.ok(await page.eval(choice), 'Tab reaches the layout choice');
    if (layout === 'portrait') {
      await page.eval('controllerShell.pendingOpen()');
      await page.until("!document.querySelector('.pane .terminal-opening')", 'terminal attached');
      await settle(page);
      assert.ok(await page.eval(choice), 'the opening terminal leaves focus in the account menu');
      await capture(page, 'layout-attached');
    }
    for (const down of [true, false]) await keyboard.press('Space', down, { windowsVirtualKeyCode: 32 });
    await page.until(`document.documentElement.dataset.layout === '${layout}'`, layout, 3000);
    const focus = layout === 'portrait' ? '.terminal-portrait-title .title-back' : '.app-bar-account';
    assert.ok(await page.eval(`document.activeElement.matches('${focus}')`), focus);
    await capture(page, 'layout-' + layout);
    if (layout === 'portrait') await clickSteady(page, `document.querySelector('${focus}')`);
  }
});

test('the mounted desktop and text input follow the app language', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1480, 844);
  await loadTerminalTool();
  const press = selector => clickSteady(page, `document.querySelector('${selector}')`);
  await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'open', tool: 'desktop', computer: 'first' }))");
  await page.until(visible('.session .stage'), 'desktop');
  await page.eval("window.screenView = document.querySelector('.session .stage').closest('.session')");
  for (const lang of ['zh-Hans', 'en']) {
    await press('.app-bar-language');
    await press('.menu:popover-open [lang=' + lang + ']');
    await page.until(`document.documentElement.lang === '${lang}'`, lang);
    await capture(page, 'mounted-desktop-' + lang);
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      screenView.isConnected && screenView.ariaLabel === t('terminal.desktop') &&
      screenView.querySelector('.stage').ariaLabel === t('session.screen') &&
      screenView.querySelector('.text-box').ariaLabel === t('session.textBox'))`), 'mounted desktop and text input');
  }
  assert.deepEqual(page.errors, []);
});
