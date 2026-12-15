import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, heldPress, pointer, keyboardOf } from '../browser-input.mjs';
import { centre, tap } from '../e2e/harness.mjs';
import { launch, openFolder, pressSidebar, settle, sidebarComputer, visible, workspaceModes } from './harness.mjs';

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
  await page.metrics(2880, 900, false, 1);
  await settle(page);
  assert.ok(await page.eval(`(() => {
    const main = document.querySelector('.view-card .files-main');
    const list = main.querySelector('.files-list').getBoundingClientRect();
    const details = main.querySelector('.files-details').getBoundingClientRect();
    return Math.abs(list.right - details.left) <= 1;
  })()`), 'the scrollable list reaches the docked inspector');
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
  const row = sidebarComputer('first');
  const all = '#group-sidebar .filter-row .computer-filter';
  const command = async (selector, label) => {
    await click(page, await centre(page, selector), 'right');
    assert.ok(await page.clickText('.menu:popover-open .menu-item', label), label);
    await settle(page);
  };
  const expanded = () => page.eval(`document.querySelector('${row} .side-press').ariaExpanded`);
  const current = () => page.eval("document.querySelector('#tabs .tab[aria-selected=true]').dataset.tabId");
  const initial = await current();
  await command(row + ' .side-press', 'Collapse');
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

test('only visible Files views report use, even when the manager stays connected', async t => {
  const page = await start(t);
  const tool = name => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${name}' }))`);
  await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
    window.fileVisibility = [];
    const channel = pageComputers.link('first').channel;
    const send = channel.send.bind(channel);
    channel.send = message => {
      if (message.t === 'files-view') fileVisibility.push(message.visible);
      return send(message);
    };
  })`);
  await tool('files');
  await page.until(visible('.drive-grid .entry-open'), 'drives');
  await openFolder(page);
  await page.eval("document.querySelector('.tool-switch [data-tool=terminal]').click()");
  await settle(page);
  assert.ok(await page.eval(visible('.pane.focused .xterm')), 'the navigation switch returns to the terminal');
  assert.equal(await page.eval("document.querySelectorAll('.tab').length"), 3);
  assert.deepEqual(await page.eval('fileVisibility'), [true, false]);
  await openFolder(page, true);
  await page.eval("document.querySelector('.workspace-layer .layer-bar button:last-child').click()");
  await settle(page);
  assert.deepEqual(await page.eval('fileVisibility'), [true, false, true, false]);
});

test('drive groups keep their leading edge, order and per-computer shortcuts across scopes', async t => {
  const page = await start(t);
  await page.metrics(2500, 960, false, 1);
  await page.eval(`(() => {
    const remember = (id, paths) => localStorage.setItem('deskway.files.recent.' + id, JSON.stringify(paths.map(p => p.map(s => btoa(s)))));
    remember('first', [['projects'], ['projects', 'Downloads'], ['projects', 'reports']]);
    remember('second', [['private']]);
    return import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'files' }));
  })()`);
  await page.until(visible('.drive-grid .entry-open'), 'drive cards');
  await settle(page);
  const shortcuts = id => page.eval(`[...document.querySelectorAll('.drives [data-computer=${id}] .place-shortcut')].map(b => b.querySelector('bdi').textContent)`);
  assert.deepEqual(await shortcuts('first'), ['Home folder', 'Downloads', 'reports']);
  assert.ok((await shortcuts('second')).includes('private'));
  assert.ok(await pressSidebar(page, 'Workstation'));
  await settle(page);
  assert.deepEqual(await shortcuts('first'), ['Home folder', 'Downloads', 'reports']);
  assert.deepEqual(await shortcuts('second'), []);
  await click(page, await centre(page, '.drive-compare'));
  assert.equal(await page.eval("document.querySelectorAll('.drives .table-head').length"), 0);
  await click(page, await centre(page, '.drive-compare'));
  await page.until("document.querySelector('.drive-grid .entry-open')?.textContent.includes('Removable')", 'cards restored');
  for (const [width, height] of [[2500, 960], [804, 390], [390, 804], [1680, 850]]) {
    await page.metrics(width, height, width < height, 1);
    await settle(page);
    await checkGrids(page);
  }
  await pressSidebar(page, 'build-box');
  await page.until("document.querySelector('.drive-grid .entry-open')?.textContent === '/'", 'single drive');
  assert.deepEqual(await shortcuts('first'), []);
  await pressSidebar(page, 'Workstation');
  await settle(page);
  const recent = '.place-section:last-child .place-shortcut';
  await click(page, await centre(page, recent), 'right');
  assert.match(await menu(page), /Copy path/);
  await keyboardOf(page).key('Escape');
  await click(page, await centre(page, recent));
  await page.until("document.querySelector('.files-path')?.innerText.includes('reports')", 'recent folder opens', 3000);
});

async function checkGrids(page) {
  assert.ok(await page.eval(`(() => {
    const view = document.querySelector('.drives');
    const box = view.getBoundingClientRect(), style = getComputedStyle(view);
    const grids = [...view.querySelectorAll('.drive-grid, .place-grid')];
    return grids.length > 0 && view.scrollWidth <= view.clientWidth + 1 && grids.every(grid => {
      const rect = grid.getBoundingClientRect();
      return rect.width > 0 && grid.scrollWidth <= grid.clientWidth + 1 &&
        Math.abs(rect.left - box.left - parseFloat(style.paddingLeft)) < 1 &&
        Math.abs(rect.width - view.clientWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) < 1 &&
        Math.abs(rect.left - grid.firstElementChild.getBoundingClientRect().left) < 1;
    });
  })()`), 'all grids use the workspace gutters and available width');
}

test('Files shares the desktop wall origin and keeps group controls reachable across window modes', { timeout: 120000 }, t =>
  workspaceModes(t, async ({ page, press, phone }) => {
    const open = tool => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
    const origin = selector => page.eval(`(() => {
      const { left, top } = document.querySelector('${selector} .computer-row').getBoundingClientRect();
      return [left, top];
    })()`);
    await open('desktop');
    await settle(page);
    const wall = await origin('.screen-wall');
    await open('files');
    await page.until(visible('.drive-grid .entry-open'), 'drive cards');
    await settle(page);
    assert.deepEqual(await origin('.drives'), wall);
    await checkGrids(page);
    if (phone) {
      await press('.drives .computer-fold');
      await page.until("document.querySelector('.drives .computer-body').inert", 'folded');
      await press('.drives .computer-fold');
    }
    await press('.drive-compare');
    await page.eval("document.querySelector('.drives').scrollLeft = 10000");
    await settle(page);
    assert.equal((await origin('.drives'))[0], wall[0]);
    await press('.drive-compare');
    await settle(page);
    await checkGrids(page);
  }));

test('standalone touch Files reflows on rotation with long paths in either scope', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(display-mode: standalone)' ? { matches: true } : match(query);
  ` });
  await page.metrics(350, 795, true, 1);
  await loadTerminalTool('zh-Hans', { portrait: true });
  await page.eval(`localStorage.setItem('deskway.files.recent.first', JSON.stringify([[btoa('long-path'.repeat(40))]]))`);
  const move = action => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace(${JSON.stringify(action)}))`);
  await move({ type: 'tool', tool: 'files' });
  for (const single of [false, true]) {
    if (single) await move({ type: 'computer', computer: 'first' });
    for (const [width, height] of [[350, 795], [795, 350], [350, 795]]) {
      await page.metrics(width, height, true, 1);
      await settle(page);
      await page.until(visible('.place-section .place-shortcut'), 'recent folder');
      assert.equal(await page.eval("document.querySelectorAll('.drives > section').length === 1"), single);
      await checkGrids(page);
      assert.ok(await page.eval(`[...document.querySelectorAll('.drive-grid .place-card, .place-grid .place-card')].every(
        card => card.scrollWidth <= card.clientWidth + 1)`));
    }
  }
});
