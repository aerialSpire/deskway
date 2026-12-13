import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture, checkToast, checkToolbar, controlsOf, emulateTitleBar, enterDetailTool, insets, launch, visible } from './harness.mjs';

// Rasterize the actual SVG at 8x so the stroke and viewBox both count towards the painted bounds.
async function checkGlyphs(page) {
  const boxes = await page.eval(async () => {
    const icons = [...document.querySelectorAll('.toolbar .tool > svg')].filter(svg => svg.getBoundingClientRect().width);
    return Promise.all(icons.map(async svg => {
      const { width, height } = svg.getBoundingClientRect();
      const w = width * 8, h = height * 8;
      const ctx = new OffscreenCanvas(w, h).getContext('2d');
      const image = new Image();
      image.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();
      ctx.drawImage(image, 0, 0, w, h);
      const pixels = ctx.getImageData(0, 0, w, h).data;
      let left = w, right = 0, top = h, bottom = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (pixels[4 * (y * w + x) + 3] < 128) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      return [svg.parentElement.ariaLabel, width, height, (right - left + 1) / 8, (bottom - top + 1) / 8];
    }));
  });
  assert.ok(boxes.length >= 4 && boxes.some(([name]) => name.includes('Disconnect')), JSON.stringify(boxes));
  for (const [, w, h, inkW, inkH] of boxes) {
    assert.ok(w === 20 && h === 20 && Math.abs(inkW - 16.5) <= .25 && Math.abs(inkH - 16.5) <= .25, JSON.stringify(boxes));
  }
}

test('desktop actions and their feedback share the picture in pages and installed windows', { timeout: 180000 }, async t => {
  const { page, load, loadTerminalTool } = await launch(t);
  for (const phone of [true, false]) for (const overlay of [false, true]) {
    const mode = (phone ? 'portrait' : 'landscape') + (overlay ? '-caption' : '-page');
    const clear = await emulateTitleBar(page, { overlay });
    await page.metrics(phone ? 390 : 1280, phone ? 844 : 960, phone, 1);
    await load({ touch: phone, portrait: phone });
    if (overlay) await insets(page, { right: 138, height: 40 });
    await page.eval("fixture.preparePanel({ view: 'desktop', name: 'Workstation', twoDisplays: false })");
    await enterDetailTool(page);
    await page.until('fixture.launchSession?.live', 'live desktop');
    await page.eval(async () => {
      const { CAPS } = await import('/js/core/proto.js');
      const s = fixture.launchSession;
      s.caps.add(CAPS.AUDIO);
      s.connection.audioTransceiver = { currentDirection: 'recvonly' };
      s.desktop.sound.sync();
    });
    await checkToolbar(page);
    await checkGlyphs(page);
    const press = controlsOf(page, phone);
    await press('.toolbar button[aria-label^="Picture"]');
    await checkToast(page);
    if (phone && !overlay) assert.equal(await page.eval("document.querySelector('.toolbar').getBoundingClientRect().bottom"), 100);
    await capture(page, 'toolbar-' + mode);
    if (phone) await press('.toolbar button[aria-label="Switch touch mode"]');
    await press('.toolbar button[aria-label^="Sound"]');
    await checkGlyphs(page);
    if (!phone) {
      await page.metrics(844, 390, false, 1);
      await checkToolbar(page);
      await press('.toolbar button[aria-label^="Picture"]');
      await checkToast(page);
    }
    await press('.toolbar button[aria-label^="Disconnect"]');
    await page.until("!document.querySelector('.toolbar')", 'desktop closed');
    await checkToast(page);
    if (!phone) await page.metrics(1280, 960, false, 1);
    await loadTerminalTool('en', { portrait: phone, computer: 'first' });
    if (overlay) await insets(page, { right: 138, height: 40 });
    await page.until(visible('.toolbar'), 'computer window');
    await checkToolbar(page);
    await capture(page, 'own-' + mode);
    await clear();
  }
  assert.deepEqual(page.errors, []);
});
