import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, heldPress, pointer, keyboardOf } from '../browser-input.mjs';
import { centre, tap } from '../e2e/harness.mjs';
import { launch, openFolder, pressSidebar, settle, sidebarComputer, visible } from './harness.mjs';

const selected = page => page.eval("[...document.querySelectorAll('.files-row input:checked')].map(el => el.closest('.files-row').querySelector('.entry-open').textContent)");
const menu = page => page.eval("document.querySelector('.menu:popover-open')?.innerText");
async function start(t) {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1680, 850, false, 1);
  await loadTerminalTool('en');
  await settle(page);
  return page;
}

test('file workspace preserves the live selection from floating card to wide and narrow containers', async t => {
  const page = await start(t);
  const layer = await openFolder(page, true, false);
  await settle(page);
  await click(page, await centre(page, layer + ' .files-row .entry-open'));
  const original = await selected(page);
  assert.equal(original.length, 1);
  assert.ok(!await page.eval(visible(layer + ' .files-details')));
  await page.eval(`document.querySelector('${layer} .layer-go').click()`);
  await page.until(visible('.view-card .files-details'), 'docked inspector');
  await settle(page);
  assert.deepEqual(await selected(page), original);
  for (const width of [860, 530, 360, 1240]) {
    await page.eval(`document.querySelector('.view-card .files-surface').style.width = '${width}px'`);
    await settle(page);
    assert.equal(await page.eval(visible('.view-card .files-details')), width >= 1240);
    assert.deepEqual(await selected(page), original);
    assert.ok(await page.eval("[...document.querySelectorAll('.view-card :is(.files-bar,.files-list,.files-main)')].every(el => el.scrollWidth <= el.clientWidth + 1)"), String(width));
  }
});

test('file workspace applies context actions to the selection and pastes stamped entries into the current folder', async t => {
  const page = await start(t);
  await openFolder(page, false, false);
  await settle(page);
  const keyboard = keyboardOf(page);
  const at = n => centre(page, '.view-card .files-row:nth-child(' + n + ') .entry-open');
  await click(page, await at(1));
  for (const type of ['mousePressed', 'mouseReleased']) await pointer(page, type, await at(2), 1, 'left', 'mouse', 2);
  await click(page, await at(1), 'right');
  assert.equal((await selected(page)).length, 2);
  assert.doesNotMatch(await menu(page), /Rename/);
  await keyboard.key('Escape');
  await click(page, await at(3), 'right');
  assert.equal((await selected(page)).length, 1);
  assert.match(await menu(page), /Rename/);
  await keyboard.key('Escape');
  await page.eval("document.querySelector('.view-card .files-row:nth-child(3) .entry-open').focus()");
  await keyboard.key('F10', { modifiers: 8 });
  assert.match(await menu(page), /Rename/);
  await keyboard.key('ArrowDown');
  assert.ok(await page.eval("document.activeElement.matches('.menu-item')"));
  await keyboard.key('Escape');
  await keyboard.key('KeyC', { modifiers: 2 });
  const previous = await page.eval("document.querySelector('.view-card .files-path').innerText");
  for (const count of [1, 2]) await click(page, await at(1), 'left', count);
  await page.until(`document.querySelector('.view-card .files-path').innerText !== ${JSON.stringify(previous)}`, 'folder opened');
  await settle(page);
  await page.until("document.activeElement.matches('.files-list')", 'list owns shortcuts again', 3000);
  await keyboard.key('KeyV', { modifiers: 2 });
  const op = await page.eval("controllerShell.events.find(([, m]) => m.t === 'job_start' && m.op.kind === 'copy')?.[1].op");
  assert.equal(op?.entries.length, 1);
  assert.ok(op.entries[0].stamp);
  assert.deepEqual(op.target.path.slice(0, -1), op.entries[0].dir.path);
});

test('terminal tab menus leave focus alone and close other attachments without terminating programs', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(2450, 850, false, 1);
  await loadTerminalTool('en', { example: 'restored' });
  await settle(page);
  const tab = '#tabs .tab';
  await page.until(visible(tab), 'tabs');
  const active = () => page.eval("document.querySelector('#tabs .tab[aria-selected=true]')?.dataset.tabId");
  const before = await active();
  const background = '#tabs .tab:not([aria-selected=true])';
  const keep = await page.eval(`document.querySelector('${background}').dataset.tabId`);
  assert.notEqual(keep, before);
  await click(page, await centre(page, background), 'right');
  assert.match(await menu(page), /Close other tabs/);
  assert.equal(await active(), before);
  await keyboardOf(page).key('Escape');
  assert.ok(!await menu(page));
  await click(page, await centre(page, background), 'right');
  assert.ok(await page.clickText('.menu:popover-open .menu-item', 'Close other tabs'));
  await page.until("document.querySelectorAll('#tabs .tab').length === 1", 'only the target remains', 3000);
  assert.equal(await active(), keep);
  assert.equal(await page.eval('controllerShell.events.some(([, m]) => m.t === "end-terminal" || m.t === "terminate")'), false);
});

test('file workspace keeps a touch hold separate from opening and dismisses details before the layer', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(360, 800, true, 1);
  await loadTerminalTool('en', { portrait: true });
  const layer = await openFolder(page, true, true);
  await settle(page);
  const path = () => page.eval(`document.querySelector('${layer} .files-path').textContent`);
  const before = await path();
  await heldPress(true, () => page.until(visible('.menu:popover-open'), 'held row menu'))(
    page, await centre(page, layer + ' .files-row .entry-open'));
  await keyboardOf(page).key('Escape');
  await settle(page);
  assert.equal(await path(), before);
  assert.equal((await selected(page)).length, 1);
  await tap(page, await centre(page, layer + ' [aria-label=Details]'));
  await page.until(visible(layer + ' .files-details'), 'overlay');
  await keyboardOf(page).key('Escape');
  assert.ok(!await page.eval(visible(layer + ' .files-details')));
  assert.ok(await page.eval(visible(layer + ' .files-row')));
  await tap(page, await centre(page, layer + ' .files-row .entry-open'));
  await page.until(`document.querySelector('${layer} .files-path').textContent !== ${JSON.stringify(before)}`, 'single tap opens');
});

test('sidebar context commands fold groups independently of computer selection', async t => {
  const page = await start(t);
  const row = sidebarComputer('first') + ' .side-press';
  const all = '#group-sidebar .filter-row .computer-filter';
  const command = async (selector, label) => {
    await click(page, await centre(page, selector), 'right');
    assert.ok(await page.clickText('.menu:popover-open .menu-item', label), label);
    await settle(page);
  };
  const expanded = () => page.eval(`document.querySelector('${row}').ariaExpanded`);
  const current = () => page.eval("document.querySelector('#tabs .tab[aria-selected=true]').dataset.tabId");
  const initial = await current();
  await command(row, 'Collapse');
  assert.equal(await expanded(), 'false');
  await command(all, 'Expand all');
  assert.equal(await expanded(), 'true');
  await command(all, 'Collapse all');
  assert.equal(await expanded(), 'false');
  assert.equal(await current(), initial);
});

test('folder background commands and header columns stay separate from file actions', async t => {
  const page = await start(t);
  await openFolder(page, false, false);
  await settle(page);
  const keyboard = keyboardOf(page);
  await click(page, await centre(page, '.view-card .files-row .entry-open'));
  const empty = await page.eval(`(() => {
    const box = document.querySelector('.view-card .files-list').getBoundingClientRect();
    return [box.left + 100, box.bottom - 40];
  })()`);
  await click(page, empty, 'right');
  assert.match(await menu(page), /New folder/);
  assert.doesNotMatch(await menu(page), /Rename/);
  await keyboard.key('Escape');
  await click(page, empty);
  assert.equal((await selected(page)).length, 0);
  await page.eval("document.querySelector('.view-card .files-list .column-sort').focus()");
  await keyboard.key('F10', { modifiers: 8 });
  assert.match(await menu(page), /Restore default columns/);
  assert.doesNotMatch(await menu(page), /New folder/);
});

test('drive overview limits wide columns and offers only this computer’s unique folder shortcuts', async t => {
  const page = await start(t);
  await page.metrics(2500, 960, false, 1);
  await page.eval(`(() => {
    const remember = (id, paths) => localStorage.setItem('deskway.files.recent.' + id, JSON.stringify(paths.map(p => p.map(s => btoa(s)))));
    remember('first', [['projects'], ['projects', 'Downloads'], ['projects', 'reports']]);
    remember('second', [['private']]);
    return import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'files' }));
  })()`);
  await page.until(visible('.drives .drive-row .entry-open'), 'table');
  await settle(page);
  assert.ok(await page.eval("document.querySelector('.drives .drive-row').offsetWidth <= 1240"));
  assert.ok(await pressSidebar(page, 'Workstation'));
  await page.until(visible('.drive-grid .entry-open'), 'drive cards');
  await settle(page);
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.place-shortcut')].map(b => b.querySelector('bdi').textContent)"),
    ['Home folder', 'Downloads', 'reports']);
  assert.ok(await page.eval("document.querySelector('.drive-grid').offsetWidth <= 1040"));
  assert.ok(await page.clickText('.drive-sort .column-sort', 'Free'));
  await page.until("document.querySelector('.drive-grid .entry-open').textContent.includes('System')", 'cards sorted');
  for (const width of [800, 480, 390]) {
    await page.metrics(width, width === 390 ? 844 : 380, width === 390, 1);
    await settle(page);
    assert.ok(await page.eval(`[...document.querySelectorAll('.drive-grid, .place-grid')].every(el =>
      el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1)`), String(width));
  }
  await page.metrics(1680, 850, false, 1);
  await settle(page);
  assert.ok(await pressSidebar(page, 'build-box'));
  await page.until("document.querySelector('.drive-grid .entry-open')?.textContent === '/'", 'single drive');
  assert.ok(!await page.eval(visible('.drive-sort')));
  assert.ok(!await page.eval("document.querySelector('.drives').innerText.includes('reports')"));
  assert.ok(await pressSidebar(page, 'Workstation'));
  await page.until(visible('.drive-sort .column-sort'), 'sorting restored');
  await settle(page);
  const recent = '.place-section:last-child .place-shortcut';
  await click(page, await centre(page, recent), 'right');
  assert.match(await menu(page), /Copy path/);
  await keyboardOf(page).key('Escape');
  await click(page, await centre(page, recent));
  await page.until("document.querySelector('.files-path')?.innerText.includes('reports')", 'recent folder opens', 3000);
});
