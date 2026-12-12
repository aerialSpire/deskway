import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click } from '../browser-input.mjs';
import { centre, tap } from '../e2e/harness.mjs';
import { capture, clickSteady, emulateTitleBar, insets, launch } from './harness.mjs';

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
            detail: statusLine(computer), choice: computerItem((name, run, options) => options.hint, computer) };
          for (const [place, el] of Object.entries(places)) {
            if (key ? !el?.textContent.includes(t(key)) : !el?.querySelector('.lat[role="button"]'))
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
