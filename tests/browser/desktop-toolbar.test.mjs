import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture, checkToast, checkToolbar, desktopControls, controlsOf, emulateTitleBar, enterDetailTool, insets, launch, visible } from './harness.mjs';

// Rasterize the actual SVG at 8x so the stroke and viewBox both count towards the painted bounds.
async function checkGlyphs(page) {
  assert.deepEqual(await page.eval(() => {
    const signal = document.querySelector('.toolbar .lat .signal');
    return [signal.offsetWidth, signal.offsetHeight, ...Array.from(signal.children, bar => bar.offsetHeight)];
  }), [18, 14, 5, 8, 11, 14]);
  const boxes = await page.eval(async () => {
    const { liveDesktop } = await import('/js/frames/app/state.js');
    const clipboard = liveDesktop().desktop.buttons.clipboard;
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
      return [svg.parentElement.ariaLabel, svg.parentElement === clipboard, width, height, (right - left + 1) / 8, (bottom - top + 1) / 8];
    }));
  });
  assert.ok(boxes.length >= 4 && boxes.some(([name]) => name.includes('Disconnect')), JSON.stringify(boxes));
  for (const [, clipboard, w, h, inkW, inkH] of boxes) {
    assert.ok(w === 20 && h === 20 && Math.abs(inkW - (clipboard ? 13.5 : 16.5)) <= .25 && Math.abs(inkH - 16.5) <= .25, JSON.stringify(boxes));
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
    await desktopControls(page);
    await checkToolbar(page);
    await checkGlyphs(page);
    const press = controlsOf(page, phone);
    await press('.toolbar button[aria-label^="Picture"]');
    await checkToast(page);
    if (phone && !overlay) assert.equal(await page.eval("document.querySelector('.toolbar').getBoundingClientRect().bottom"), 100);
    await capture(page, 'toolbar-' + mode);
    await press('.toolbar button[aria-label="Switch touch mode"]');
    if (!phone) {
      await press('.toolbar button[aria-label="Mouse"]');
      await page.until(visible('.mousepad button[aria-label="Lock pointer"]'), 'pointer lock in mouse controls');
      await press('.toolbar button[aria-label="Mouse"]');
    }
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
    assert.equal(await page.eval("!!document.querySelector('.toast')?.textContent.includes('disconnected')"), false);
    if (!phone) await page.metrics(1280, 960, false, 1);
    await loadTerminalTool('en', { portrait: phone, computer: 'first' });
    if (overlay) await insets(page, { right: 138, height: 40 });
    await desktopControls(page);
    await checkToolbar(page);
    await page.until("!document.documentElement.hasAttribute('data-own-launch')", 'launch cover gone');
    assert.deepEqual(await page.eval(() => {
      const bar = document.querySelector('.app-bar');
      return [document.title, bar.innerText, bar.children.length, !!bar.querySelector('img'),
        !!bar.querySelector('.shell-caption-line .line')?.offsetWidth, !!document.querySelector('.tool-switch, .app-bar-end, #group-sidebar, .workspace-portrait-bar'),
        document.querySelectorAll('#app > .desktop-window .view-card > .session').length];
    }), ['Remote desktop - Workstation', 'Remote desktop - Workstation', 3, true, true, false, 1]);
    await capture(page, 'own-' + mode);
    await press('.toolbar .lat');
    await page.until(visible('#connection-details'), 'child signal opens details');
    await clear();
  }
  assert.deepEqual(page.errors, []);
});

// Keep the browser's real WindowProxy. A channel announcement alone cannot provide one.
for (const overlay of [false, true]) test('a desktop opened from this ' + (overlay ? 'installed frame' : 'page') + ' can be focused and disconnected from either window', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await emulateTitleBar(page, { overlay });
  await page.metrics(1280, 850, false, 1);
  await loadControllerWindows({ portrait: false });
  if (overlay) await insets(page, { right: 138, height: 40 });
  const press = controlsOf(page);
  await page.eval(() => {
    localStorage.setItem('deskway.windows', '1');
    const open = window.open;
    window.open = (...args) => window.child = open(...args);
  });
  await press('.card .card-open');
  await press('[data-page=detail] :is(button.preview, .display-tile)');
  await page.until("!!window.child?.document.querySelector('.desktop-window .toolbar')", 'real desktop window');
  await page.send('Page.bringToFront');
  await page.until(visible('.empty[data-over] button'), 'main window placeholder');
  await capture(page, 'elsewhere-' + (overlay ? 'caption' : 'page'));
  await page.eval(() => {
    const focus = child.focus.bind(child);
    window.focusCount = 0;
    child.focus = () => { focusCount++; focus(); };
  });
  await press('.empty[data-over] button');
  await page.until('focusCount > 0 && child.document.hasFocus()', 'the child receives focus');
  await page.send('Page.bringToFront');
  // Disconnect in the child, then open a screen from the wall and disconnect in the opener.
  const wall = '.screen-wall';
  await page.eval(async () => {
    const { state, setDevices } = await import('/js/frames/app/state.js');
    setDevices(state.devices.map(d => ({ ...d, displays: [{ id: 'main', x: 0, y: 0, w: 1280, h: 800, primary: true }] })));
  });
  await page.eval(`child.document.querySelector('.toolbar button[aria-label^="Disconnect"]').click()`);
  await page.until('child.closed && ' + visible(wall), 'child disconnect returns to screens');
  assert.equal(await page.eval("!!document.querySelector('.desktop-surface')"), false);
  const openScreen = async () => {
    await press(wall + ' .card-open');
    await page.until("!child.closed && !!child.document.querySelector('.desktop-window .toolbar')", 'new desktop from screen list');
    await page.send('Page.bringToFront');
  };
  await openScreen();
  await press('.empty[data-over] button:last-child');
  await page.until('child.closed && ' + visible(wall), 'opener disconnect closes the child');
  await openScreen();
  await page.send('Page.reload');
  await page.until("!window.child && document.querySelector('.empty[data-over] button')?.offsetWidth", 'presence after reloading the opener');
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.empty[data-over] button')].map(b => b.innerText)"), ['Move it back', 'Disconnect the remote desktop']);
  await press('.empty[data-over] button:last-child');
  await page.until(visible(wall), 'opener disconnect returns to screens');
  assert.equal(await page.eval("!!document.querySelector('.desktop-surface')"), false);
  assert.deepEqual(page.errors, []);
});
