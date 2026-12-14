import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, clickSteady, hover, pointer, tap } from '../browser-input.mjs';
import { desktopControls, checkToolbar, capture, openFolder, settle, visible, workspaceModes } from './harness.mjs';

const layer = '.workspace-layer';
const cursors = { n: 'ns', s: 'ns', e: 'ew', w: 'ew', ne: 'nesw', sw: 'nesw', nw: 'nwse', se: 'nwse' };
const box = page => page.eval(`(() => {
  const { left, top, right, bottom } = document.querySelector('${layer}').getBoundingClientRect();
  return [left, top, right, bottom];
})()`);

// Compare the same pixels with and without the handle, preserving hover, capture,
// the rounded border, shadow and whatever is underneath the window.
async function paint(page, selector, state, divider = false) {
  const node = `document.querySelector('${selector}')`;
  const clip = await page.eval(`(() => {
    const r = ${node}.getBoundingClientRect();
    const width = Math.min(32, Math.ceil(r.width) + 4), height = Math.min(32, Math.ceil(r.height) + 4);
    return { x: Math.floor(r.x + (r.width - width) / 2), y: Math.floor(r.y + (r.height - height) / 2), width, height, scale: 1 };
  })()`);
  const pixels = async () => (await page.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })).result.data;
  const actual = await pixels();
  const property = divider ? '--seam-opacity' : 'opacity';
  await page.eval(`${node}.style.setProperty('${property}', '0')`);
  const reference = await pixels();
  await page.eval(`${node}.style.removeProperty('${property}')`);
  assert.equal(actual !== reference, divider, selector + ' ' + state);
}

async function resize(page, edge, cursor) {
  const selector = layer + ' > [data-edge=' + edge + ']';
  const before = await box(page);
  await hover(page, [1, 1]);
  await paint(page, selector, 'rest');
  const start = await hover(page, selector);
  assert.equal(await page.eval(`getComputedStyle(document.elementFromPoint(${start})).cursor`), cursor + '-resize', edge);
  await paint(page, selector, 'hover');
  const delta = side => edge.includes(side) ? ('wn'.includes(side) ? -8 : 8) : 0;
  const end = [start[0] + delta('w') + delta('e'), start[1] + delta('n') + delta('s')];
  const expected = before.map((v, i) => v + delta('wnes'[i]));
  await pointer(page, 'mousePressed', start);
  await pointer(page, 'mouseMoved', end);
  assert.deepEqual(await box(page), expected, edge);
  assert.equal(await page.eval(`getComputedStyle(document.elementFromPoint(${end})).cursor`), cursor + '-resize', edge);
  await paint(page, selector, 'drag');
  await pointer(page, 'mouseReleased', end);
  assert.deepEqual(await box(page), expected, edge);
}

async function divider(page, selector, axis = 'x') {
  await page.until(visible(selector), selector);
  const start = await hover(page, selector);
  const node = `document.querySelector('${selector}')`;
  assert.equal(await page.eval(`${node}.dataset.seam`), axis, selector);
  await paint(page, selector, 'hover', true);
  await pointer(page, 'mousePressed', start);
  const end = start.map((v, i) => v + (i === Number(axis === 'y') ? 5 : 0));
  await pointer(page, 'mouseMoved', end);
  await paint(page, selector, 'drag', true);
  await pointer(page, 'mouseReleased', end);
}

test('floating windows resize invisibly and only dividers light up', { timeout: 900000 }, t =>
  workspaceModes(t, async ({ page, phone, mode, press }) => {
    const open = tool => page.eval(`import('/js/frames/workspace/page.js').then(m =>
      m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
    // A fresh document can resume the Files tool from the previous portrait case.
    if (phone) await open('terminal');
    for (const kind of ['files', 'desktop']) {
      if (kind === 'files') {
        await openFolder(page, true, phone);
      } else {
        await openFolder(page, false, phone);
        const input = phone ? tap : click;
        await clickSteady(page, `[...document.querySelectorAll('.view-card .files-row')]
          .find(row => row.textContent.includes('README.md'))?.querySelector('.entry-menu')`, input);
        await clickSteady(page, `[...document.querySelectorAll('.menu:popover-open .menu-item')]
          .find(item => item.textContent.includes('Open on computer'))`, input);
        await page.until(visible(layer + ' .session'), 'desktop layer');
        await desktopControls(page);
        await checkToolbar(page, layer);
        await capture(page, 'desktop-layer-' + mode);
        await press(layer + ' .toolbar .lat');
        await page.until(visible('#connection-details'), 'desktop layer connection details');
        await press(layer + ' .toolbar .lat');
        await page.until("!document.querySelector('.connection-panel')", 'details dismissed');
      }
      await settle(page);
      const edges = await page.eval(`[...document.querySelectorAll('${layer}[data-kind=${kind}] > [data-edge]')]
        .filter(el => el.getClientRects().length).map(el => el.dataset.edge).sort()`);
      assert.deepEqual(edges, phone ? [] : Object.keys(cursors).sort(), mode);
      for (const edge of edges) await resize(page, edge, cursors[edge]);
      await capture(page, 'edges-' + kind + '-' + mode);
      if (!phone && kind === 'files') await divider(page, layer + ' .column-edge');
      await press(layer + (phone ? ' .layer-back' : ' .layer-bar button:last-child'));
      await page.until("document.querySelector('.workspace-layer').hidden", 'closed');
    }
    if (phone) return;
    await divider(page, '.view-card .files-list .column-edge');
    for (const tool of ['files', 'desktop', 'ai', 'terminal']) {
      await open(tool);
      await settle(page);
      if (tool === 'files') {
        await press('.drive-compare');
        await divider(page, '.drives-table .column-edge');
      }
      await divider(page, '#group-sidebar-divider');
    }
    for (const direction of ['right', 'down']) {
      await press('.pane.focused [data-pane-action=' + direction + ']');
      await press('#terminal-computer-dialog[open] .list-row');
      await divider(page, '.split.' + direction + ' > .gap', direction === 'right' ? 'x' : 'y');
    }
  }));
