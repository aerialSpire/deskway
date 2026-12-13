import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emulateTitleBar, fromAccountMenu, insets, launch, visible } from './harness.mjs';

test('Home keeps the initial and manually switched layouts through resize and reload', async t => {
  const { page, loadControllerWindows } = await launch(t);
  const check = async layout => assert.deepEqual(await page.eval(
    "[document.documentElement.dataset.layout, localStorage.getItem('deskway.layout')]"), [layout, layout]);
  const reload = async () => {
    await page.eval('window.beforeReload = true');
    await page.send('Page.reload');
    await page.until('!window.beforeReload && ' + visible('[data-page=list]'), 'Home reloaded');
  };
  await page.metrics(600, 800);
  await loadControllerWindows();
  await check('landscape');
  await page.metrics(390, 844);
  await check('landscape');
  await reload();
  await check('landscape');
  assert.ok(await fromAccountMenu(page, 'Switch to portrait layout'));
  await check('portrait');
  await page.metrics(1440, 900);
  await check('portrait');
  await reload();
  await check('portrait');
});

test('narrowing Home never adds columns or reduces the card minimum', async t => {
  const { page, loadControllerWindows } = await launch(t);
  for (const overlay of [false, true]) for (const portrait of [false, true]) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(1920, 1080);
    await loadControllerWindows({ portrait });
    if (overlay) await insets(page, { right: 138, height: 40 });
    await page.until(visible('.grid .card'), 'Home cards');
    let previous = Infinity;
    for (const [width, height] of [[1920, 1080], [1440, 900], [1200, 1100], [1100, 1100], [1000, 1000], [990, 480], [600, 900], [390, 844]]) {
      await page.metrics(width, height);
      const [layout, mode, columns, smallest] = await page.eval(`(() => {
        const grid = document.querySelector('.grid');
        const tracks = getComputedStyle(grid).gridTemplateColumns.split(' ');
        const { layout, window } = document.documentElement.dataset;
        return [layout, window, tracks.length, Math.min(...Array.from(grid.querySelectorAll('.card'),
          card => card.getBoundingClientRect().width))];
      })()`);
      const label = `${layout} ${mode} ${width}x${height}: ${columns} columns, ${smallest}px`;
      assert.equal(layout, portrait ? 'portrait' : 'landscape', label);
      assert.equal(mode, overlay ? 'caption' : 'page', label);
      if (width === 1920) assert.equal(columns, portrait ? 7 : 3, label);
      if (width === 390) assert.equal(columns, portrait ? 2 : 1, label);
      assert.ok(columns <= previous && smallest >= (portrait ? 160 : 300), label);
      previous = columns;
    }
    await clear();
  }
});
