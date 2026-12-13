import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, keyboardOf } from '../browser-input.mjs';
import { hover, lit, WEB_TEXTS, tap } from '../e2e/harness.mjs';
import { workspaceModes, visible, capture, settle, clickSteady, launch } from './harness.mjs';

test('pane controls align with the label and the corner', { timeout: 180000 }, t => workspaceModes(t, async ({ page, phone, mode }) => {
  if (phone) return;
  await page.until(visible('.pane.focused .pane-title'), 'pane title');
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
  await capture(page, 'pane-' + mode);
}));

test('End terminal opens a confirmation that can be cancelled', { timeout: 180000 }, t => workspaceModes(t, async ({ page, phone, mode, press, lang }) => {
  if (!phone) await hover(page, '#group-sidebar .group-sidebar-row');
  await press(phone ? '.terminal-portrait-row .dropdown > button' : '#group-sidebar .group-sidebar-row .terminal-actions button');
  const end = `[...document.querySelectorAll('.menu:not([hidden]) .menu-item')].find(el => el.textContent.includes(${lit(WEB_TEXTS[lang]['terminal.end_terminal'])}))`;
  await page.eval(end + ".scrollIntoView({ block: 'nearest' })");
  await clickSteady(page, end, phone ? tap : click);
  await page.until(visible('#confirm[open]'), 'confirmation');
  await settle(page);
  await capture(page, 'end-' + mode);
  await keyboardOf(page).key('Enter');
  assert.ok(await page.eval("document.querySelector('#confirm').open"), 'Enter on the background leaves the question open');
  await press('#confirm-cancel');
  await page.until("!document.querySelector('#confirm[open]')", 'cancelled');
}));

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
    if (phone) {
      const [top, heading] = await page.eval(`(() => {
        const first = document.querySelector('.terminal-portrait-computer');
        const group = first.querySelector(':scope > section');
        const rect = el => el.getBoundingClientRect();
        return [rect(first).top - rect(first.parentElement).top,
          rect(group.querySelector('.list')).top - rect(group.querySelector('.terminal-portrait-group bdi')).bottom];
      })()`);
      assert.ok(top >= heading, "space above the first computer");
    }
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
