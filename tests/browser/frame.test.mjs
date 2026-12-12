// The app frame (docs/design.md, Page structure): one app bar made once for every page and the workspace, a refresh that
// moves nothing, page titles that never go into an installed window's title bar, and the frame's places in the four
// modes, held to a baseline (SNAPSHOT=1 writes it again after a change that is meant).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { emulateTitleBar, insets, launch, visible } from './harness.mjs';

const lit = JSON.stringify;
const openPage = (page, module, render, setup = '') => page.eval(`(async () => { ${setup}
  (await import('/js/pages/${module}.js'))[${lit(render)}](); })()`);
const workspace = (page, move) => page.eval(`import('/js/frames/workspace/open.js').then(({ openWorkspace }) => openWorkspace(${lit(move)}))`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

test('the app bar is made once and stays the same element on every page and tool', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(1280, 800, false, 1);
  await loadControllerWindows();
  await page.eval(`document.querySelector('.app-bar').dataset.probe = 'first'`);
  const same = async (where) => assert.deepEqual(await page.eval(`[document.querySelectorAll('.app-bar').length,
    document.querySelector('.app-bar')?.dataset.probe, document.querySelectorAll('.app-bar-brand img').length]`), [1, 'first', 1], where);
  await same('home');
  for (const tool of ['terminal', 'desktop', 'files', 'ai']) {
    await page.eval(`document.querySelector('.tool-switch [data-tool=${tool}]').click()`);
    await page.until(`document.querySelector('.terminal-tool')?.dataset.tool === ${lit(tool)}`, tool);
    await same(tool);
  }
  await page.eval(`document.querySelector('.app-bar-settings').click()`);
  await page.until(`!!document.querySelector('[data-page=settings]')`, 'settings');
  await same('settings');
  await page.eval(`document.querySelector('.app-bar-brand').click()`);
  await page.until(`!!document.querySelector('[data-page=list]')`, 'home again');
  await same('home again');
  await openPage(page, 'account', 'renderAccount');
  await same('account');
});

test('a refresh moves nothing on the home page or in the workspace', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows, loadTerminalTool } = await launch(t);
  const places = (selector) => page.eval(`JSON.stringify([...document.querySelectorAll(${lit(selector)})]
    .map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }))`);
  for (const [width, height, touch] of [[1280, 800, false], [390, 844, true]]) {
    await page.metrics(width, height, touch, 1);
    await loadControllerWindows();
    await settle();
    const home = '.app-bar *, .page .heading, .card, .card *';
    const before = await places(home);
    await page.eval(`import('/js/frames/app/state.js').then(({ render }) => render())`);
    await settle();
    assert.equal(await places(home), before, `home ${width}`);
  }
  await page.metrics(1280, 800, false, 1);
  await loadTerminalTool('en');
  await settle();
  const sidebar = '.app-bar *, #group-sidebar .side-row, #group-sidebar .group-sidebar-row';
  const before = await places(sidebar);
  // The page drawn again, as a message from the server does it.
  await page.eval(`import('/js/frames/app/state.js').then(({ render }) => render())`);
  await settle();
  assert.equal(await places(sidebar), before, 'workspace');
});

test('in an installed window the bar is the title bar and page titles stay out of it', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  const clear = await emulateTitleBar(page, { overlay: true });
  await page.metrics(1280, 800, false, 1);
  await loadControllerWindows();
  await insets(page, { x: 0, right: 138, height: 40 });
  await openPage(page, 'account', 'renderAccount');
  await page.until(visible('[data-page] .heading h1'), 'the account title');
  assert.deepEqual(await page.eval(`[document.documentElement.dataset.window, document.querySelectorAll('#app-bar-root h1').length,
    !!document.querySelector('#app .heading h1')]`), ['caption', 0, true]);
  await clear();
});

// The frame's places in the four modes: a browser tab and an installed window, landscape and portrait.
test('the frame stands where its baseline says in the four modes', { timeout: 120000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  const file = new URL('./baselines/frame.json', import.meta.url);
  const parts = ['.app-bar', '.app-bar-brand', '.tool-switch', '.app-bar-capsule', '.app-bar-scan', '.app-bar-layout',
    '.app-bar-settings', '.app-bar-account', '.page .heading', '.page .heading h1'];
  const seen = {};
  for (const [mode, [width, height, touch], overlay] of [['landscape', [1280, 800, false], false], ['landscape-window', [1280, 800, false], true],
    ['portrait', [390, 844, true], false], ['portrait-window', [390, 844, true], true]]) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(width, height, touch, 1);
    await loadControllerWindows();
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    await openPage(page, 'account', 'renderAccount');
    await settle();
    seen[mode] = JSON.parse(await page.eval(`JSON.stringify(Object.fromEntries(${lit(parts)}.map((selector) => {
      const el = document.querySelector(selector), r = el?.getBoundingClientRect();
      return [selector, !el || !r.width ? null : [r.x, r.y, r.width, r.height].map(Math.round)];
    })))`));
    await clear();
  }
  if (process.env.SNAPSHOT) await writeFile(file, JSON.stringify(seen, null, 2) + '\n');
  assert.deepEqual(seen, JSON.parse(await readFile(file, 'utf8')));
});
