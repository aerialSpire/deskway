import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, drag } from '../browser-input.mjs';
import { centre } from '../e2e/harness.mjs';
import { capture, launch, settle, visible } from './harness.mjs';

test('resource navigation opens each overview, reuses tabs and restores mixed splits', { timeout: 90000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1440, 900, false, 1);
  await loadTerminalTool('zh-Hans', { portrait: false });
  const switchTo = async (tool, target) => {
    await click(page, await centre(page, '.tool-switch [data-tool=' + tool + ']'));
    await page.until(visible('.pane.focused ' + target), 'switch to ' + tool);
    await settle(page);
  };
  const firstTab = async () => {
    await click(page, await centre(page, '.tab .tab-display'));
    await page.until(visible('.pane .xterm'), 'return to terminal tab');
  };
  const split = async (selector, x, y) => {
    await page.until(visible(selector), selector);
    await settle(page);
    const start = await centre(page, selector);
    await drag(page, start, [start[0] + 12, start[1]], [x, y]);
    await settle(page);
  };
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await switchTo('desktop', '.screen-wall');
  await switchTo('files', '.drives');
  await switchTo('terminal', '.xterm');
  await switchTo('files', '.drives');
  await firstTab();
  await page.until(visible('.side-row[data-item] .side-press'), 'folders');
  assert.ok(await page.eval(visible('.pane.focused .xterm')));
  await split('.side-row[data-item] .side-press', 1360, 400);
  await capture(page, 'first-split');
  await page.until(visible('.split .files-row'), 'folder next to terminal');
  await switchTo('desktop', '.screen-wall');
  await firstTab();
  await split('.filter-row + .side-row .side-press', 1100, 850);
  await page.until(visible('.split .screen-wall'), 'screen wall');
  const snapshot = () => page.eval("JSON.parse(localStorage.getItem('deskway.terminals.fixture')).workspace");
  const original = await snapshot();
  assert.equal(original.layout.tabs.length, 2);
  assert.equal(Object.keys(original.views).length, 3);
  await loadTerminalTool('zh-Hans', { portrait: false });
  await page.until(visible('.split .files-row'), 'restored folder');
  await page.until(visible('.split .screen-wall'), 'restored wall');
  await page.until(visible('.split .xterm'), 'restored terminal');
  assert.deepEqual((await snapshot()).layout, original.layout);
  for (const theme of ['dark', 'light']) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await settle(page);
    await capture(page, 'mixed-' + theme);
  }
  await page.eval("document.querySelector('#group-toggle').click()");
  await settle(page);
  await capture(page, 'rail');
  assert.deepEqual(page.errors, []);
});

test('two folders share one host connection and an expired shell leaves a reusable slot', { timeout: 90000 }, async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1400, 840, false, 1);
  await loadTerminalTool('en', { portrait: false });
  await page.until(visible('.pane.focused .xterm'), 'terminal');
  await page.eval(`import('/js/session/computers.js').then(({ pageComputers }) => {
    const channel = pageComputers.link('first').channel;
    window.openedChannels = [];
    for (const key of ['openFileManager', 'openFileContent']) {
      const open = channel[key].bind(channel);
      channel[key] = () => { openedChannels.push(key); return open(); };
    }
    document.querySelector('.tool-switch [data-tool=files]').click();
  })`);
  const folder = '.side-row[data-item] .side-press';
  await page.until(visible(folder), 'folder shortcuts');
  await page.eval("document.querySelector('.tab').click()");
  await page.until(visible('.pane .xterm'), 'terminal tab');
  for (const index of [0, 1]) {
    await settle(page);
    const start = await page.eval(`(() => {
      const box = document.querySelectorAll('${folder}')[${index}].getBoundingClientRect();
      return [box.left + 18, box.top + box.height / 2];
    })()`);
    await drag(page, start, [start[0] + 12, start[1]], [1350, 480]);
    await page.until(`document.querySelectorAll('.resource-pane .files-list').length === ${index + 1}`, 'folder count');
  }
  assert.deepEqual(await page.eval('openedChannels'), ['openFileManager', 'openFileContent']);
  await page.eval("controllerShell.list('first', { rows: [{ id: 2 }] })");
  await page.until(visible('.resource-vacancy'), 'expired terminal');
  await page.eval("document.querySelector('.resource-vacancy .dropdown button').click()");
  await page.until(visible('.resource-vacancy .menu-item'), 'existing terminal choice');
  await page.eval("document.querySelector('.resource-vacancy .menu-item').click()");
  await page.until(visible('.split .xterm'), 'replacement terminal');
  assert.equal(await page.eval("document.querySelectorAll('.split .pane').length"), 3);
  assert.deepEqual(page.errors, []);
});
