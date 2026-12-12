import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, swipe } from '../browser-input.mjs';
import { centre, tap } from '../e2e/harness.mjs';
import { capture, clickSteady, emulateTitleBar, insets, launch } from './harness.mjs';

test('browser refusals explain the failure instead of announcing success', { timeout: 90000 }, async (t) => {
  const { page, loadControllerWindows } = await launch(t);
  for (const portrait of [false, true]) for (const overlay of [false, true]) for (const theme of ['light', 'dark']) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(portrait ? 390 : 1280, 844, portrait, 1);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await loadControllerWindows();
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    await page.eval(`(async () => {
      const { Pointer } = await import('/js/tools/desktop/pointer.js');
      const { DesktopBar } = await import('/js/tools/desktop/bar.js');
      const { t } = await import('/js/core/i18n.js');
      const stage = document.createElement('div');
      const refuse = async () => { throw new Error('refused'); };
      stage.requestPointerLock = stage.requestFullscreen = refuse;
      const pointer = new Pointer({ stage });
      const bar = new DesktopBar({ root: stage, screen: () => stage, stage, changed() {} });
      bar.use({ buttons: { pointer: pointer.lockBtn } });
      pointer.lockBtn.hidden = false;
      stage.append(pointer.lockBtn, bar.full, bar.strip);
      document.querySelector('#app').replaceChildren(stage);
      window.feedback = key => document.querySelector('.toast')?.textContent === t(key);
    })()`);
    for (const [index, key] of [[1, 'tb.pointerFailed'], [2, 'tb.fullFailed']]) {
      await (portrait ? tap : click)(page, await centre(page, '#app > div > button:nth-child(' + index + ')'));
      await page.until("feedback('" + key + "')", key);
      await page.eval('new Promise(requestAnimationFrame)');
      assert.ok(await page.eval("feedback('" + key + "')"));
    }
    await capture(page, ['failure', portrait ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-'));
    await page.eval(`import('/js/tools/desktop/screenshot.js').then(({ screenshot }) => {
      const frame = Object.assign(document.createElement('canvas'), { width: 240, height: 160 });
      const ctx = frame.getContext('2d');
      ctx.fillStyle = '#5289be';
      ctx.fillRect(0, 0, 240, 160);
      ctx.fillStyle = '#e7f2ff';
      ctx.fillRect(60, 40, 120, 80);
      window.sent = null;
      screenshot('Send a screenshot to Build', () => frame, async blob => {
        const result = await createImageBitmap(blob);
        window.sent = [result.width, result.height];
      });
    })`);
    const press = () => clickSteady(page, "document.querySelector('.overlay:not(.dialog-leaving) .dialog-actions .primary')", portrait ? tap : click);
    await press();
    await page.until("!!document.querySelector('.shot-preview')", 'crop preview');
    await page.eval(`(async () => {
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      const dialog = document.querySelector('.dialog:has(.shot-preview)');
      await Promise.allSettled(dialog.getAnimations().map(a => a.finished));
    })()`);
    const [x, y] = await centre(page, '.shot-preview canvas');
    await swipe(page, [x - 60, y - 40], [12, 8], 10);
    await page.until("!!document.querySelector('.dialog:has(.shot-preview) .primary:enabled')", 'selection complete');
    assert.equal(await page.eval('sent'), null);
    await capture(page, ['crop', portrait ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-'));
    // Chrome can consume a tap immediately after a swipe as a gesture stop.
    if (portrait) await new Promise(resolve => setTimeout(resolve, 250));
    await press();
    await page.until('!!sent', 'confirmed crop');
    assert.deepEqual(await page.eval('sent'), [120, 80]);
    await clear();
  }
});
