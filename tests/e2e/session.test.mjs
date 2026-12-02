// A session from the first device: the computer's page with its displays, connecting signed
// with a computer-key MAC, reconnecting with a fresh offer, switching displays, the pointer,
// the "Keyboard" button, full screen and the toolbar there, and the video's numbers.
// Leaves the session open on `h.a`.
import { sleep, detailPreview, click, t, q, lit } from './harness.mjs';
import { MIN_VERSION } from '../../web/static/js/proto.js';

function decodeBox(view, display) {
  const long = Math.max(view.maxW, view.maxH);
  const short = Math.min(view.maxW, view.maxH);
  return display.w >= display.h ? [long, short] : [short, long];
}

// The video's size follows what the page shows and decodes (`view`): a phone gets no more than
// its screen, a window that grows gets more, a 4K-sized window gets the display at up to the
// encoder's highest H.264 level. And a display that comes back is waited for frame by frame.
async function viewSizes(h, a) {
  const size = `s.info().w + 'x' + s.info().h`;
  const fits = `(s.info().view && s.info().w <= s.info().view.w && s.info().h <= s.info().view.h)`;
  const display = await a.v(`(() => { const i = s.info(); return i.displays.find((x) => x.id === i.display); })()`);
  const aspect = (w, hh) => Math.abs((w / hh) / (display.w / display.h) - 1) < 0.01;
  await a.metrics(1440, 900);
  await a.until(`${fits} && s.info().view.w === Math.round(s.el.stage.getBoundingClientRect().width)`, 'video within a 1440x900 window', 10000);
  const wide = await a.v(`s.info()`);
  h.check('view: the page tells the host its stage in device pixels and what it decodes smoothly (MediaCapabilities)', wide.view.maxW >= 1280 && wide.view.fps > 0, JSON.stringify(wide.view));
  h.check('view: the video is no larger than the window and keeps the display\'s shape', aspect(wide.w, wide.h), `${wide.w}x${wide.h} for ${display.w}x${display.h} in ${wide.view.w}x${wide.view.h}`);

  await a.metrics(390, 844, true);
  await a.until(`s.info().view?.w === 1170`, 'the phone viewport reaches the session', 10000);
  const phoneView = await a.v(`s.info().view`);
  const [phoneW, phoneH] = decodeBox(phoneView, display);
  const widthLimit = Math.min(display.w, phoneView.w, phoneW, Math.min(phoneView.h, phoneH) * display.w / display.h);
  await a.until(`${fits} && s.info().w >= ${Math.floor(widthLimit * 0.95)}`, 'video sized for a phone', 10000);
  const phone = await a.v(`s.info()`);
  h.check('view: a phone-sized viewer (390x844 at 3x) gets a stream no larger than its screen', phone.w <= 1170 && phone.h <= 2532 && aspect(phone.w, phone.h), `${phone.w}x${phone.h}`);

  await a.metrics(1440, 900);
  await a.until(`s.info().view.w === ${wide.view.w} && ${size} === ${JSON.stringify(`${wide.w}x${wide.h}`)}`, 'video back at the window size', 10000);
  h.check('view: restoring the window restores the stream size', true, `${phone.w}x${phone.h} -> ${wide.w}x${wide.h}`);

  // A pixel-ratio change alone (another monitor) is covered by tests/unit/constraints.test.mjs:
  // DevTools' emulated ratio updates media queries without dispatching their change event.

  // A 4K-sized window: the display at its own size, or as near as this browser's decode box
  // (turned like the display) and H.264 level 5.2 allow.
  await a.metrics(3840, 2560);
  const [bw, bh] = decodeBox(wide.view, display);
  const want = Math.floor(display.w * Math.min(1, 3840 / display.w, 2560 / display.h, bw / display.w, bh / display.h));
  await a.until(`s.info().w >= ${Math.floor(want * 0.95)}`, 'video at 4K', 15000);
  const big = await a.v(`s.info()`);
  const mbs = Math.ceil(big.w / 16) * Math.ceil(big.h / 16);
  h.check('view: a 4K-sized window gets the reported display within the decode box and level 5.2 (36864 macroblocks)', mbs <= 36864 && big.w <= Math.min(bw, display.w) && big.h <= Math.min(bh, display.h) && aspect(big.w, big.h), `${big.w}x${big.h} (${mbs} MBs) for ${display.w}x${display.h}, box ${bw}x${bh}`);
  const s1 = await a.v(`s.stats()`);
  await sleep(1500);
  const s2 = await a.v(`s.stats()`);
  h.check('view: 4K frames keep being decoded', s2.decoded >= s1.decoded && s2.w === big.w, `${s1.decoded} -> ${s2.decoded}`);
  await a.metrics(1440, 900);
  await a.until(`${size} === ${JSON.stringify(`${wide.w}x${wide.h}`)}`, 'video back at the window size', 10000);

  // The display goes and comes back: input waits for a newly presented frame (the keyframe
  // asked for), seen through requestVideoFrameCallback.
  await a.v(`s.fromHost({ t: 'capture', v: 'no-display' })`);
  h.check('capture: no display blocks input', await a.v(`s.info().capture === 'no-display'`));
  await a.v(`s.fromHost({ t: 'capture', v: 'ready' })`);
  await a.until(`s.info().capture === null`, 'a new frame after the display came back', 8000);
  h.check('capture: input resumes with the next frame presented', true);
}

async function checkDisplayMap(h, a, computer, displays) {
  const left = Math.min(...displays.map((d) => d.x));
  const top = Math.min(...displays.map((d) => d.y));
  const width = Math.max(...displays.map((d) => d.x + d.w)) - left;
  const height = Math.max(...displays.map((d) => d.y + d.h)) - top;
  const tiles = displays.map((d, index) => {
    const i = index + 1;
    return {
      thumb: `${computer.id}|${d.id}`,
      label: d.primary ? t('display.tileMain', { i }) : String(i),
      aria: t(d.primary ? 'display.tileLabelMain' : 'display.tileLabel', { i, size: `${d.w}×${d.h}` }),
      box: [(d.x - left) / width, (d.y - top) / height, d.w / width, d.h / height],
    };
  });
  h.check('the detail map shows every display at its reported position and size, with its label', await a.eval(`(() => {
    const map = document.querySelector('.display-map');
    if (!map || document.querySelector('.preview.clickable')) return false;
    const bounds = map.getBoundingClientRect();
    const expected = ${lit(tiles)};
    const shown = [...map.querySelectorAll('.display-tile')];
    return shown.length === expected.length && Math.abs(bounds.height - bounds.width * ${height / width}) < 1 &&
      shown.every((tile, i) => {
        const want = expected[i];
        const r = tile.getBoundingClientRect();
        const box = [r.left - bounds.left, r.top - bounds.top, r.width, r.height];
        return tile.querySelector('img').dataset.screenThumb === want.thumb &&
          tile.querySelector('.display-label').textContent === want.label &&
          tile.getAttribute('aria-label') === want.aria &&
          want.box.every((part, j) => Math.abs(box[j] - part * (j % 2 ? bounds.height : bounds.width)) < 1);
      });
  })()`), `${displays.length} displays`);
}

export const area = {
  name: 'session',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    await h.freeComputer(a);
    await a.v(`d.show('list')`);
    await a.until(`!!document.querySelector('.card')`, 'computer list');
    const computer = await h.computer(a);
    const caps = computer.caps ?? [];
    const displays = [...(computer.displays ?? [])].sort((x, y) => x.x - y.x || x.y - y.y);
    const multi = displays.length > 1;
    const preview = detailPreview(displays);
    const detail = `d.view() === 'detail' && d.deviceId() === ${lit(computer.id)} && !!document.querySelector('[data-page="detail"]')`;
    await a.eval(`document.querySelector('.card-open').click()`);
    await a.until(preview.ready, 'the detail preview for the reported displays');
    const terminalShown = await a.eval(`[...document.querySelectorAll('[data-page="detail"] button')].some((b) => b.getClientRects().length > 0 && b.textContent === ${q('terminal.label')})`);
    h.check('the Terminal entry is shown exactly when the computer announces the workspace capability', terminalShown === caps.includes('workspace'));
    h.check('card opens detail, not a session', await a.eval(`!document.querySelector('.session')`));
    if (multi) {
      await checkDisplayMap(h, a, computer, displays);
    } else {
      h.check('the detail page shows one labeled, clickable preview', await a.eval(`
        !document.querySelector('.display-map, .display-tile') &&
        document.querySelector(${lit(preview.buttons)}).getAttribute('aria-label') === ${q('detail.takeOverLabel', { name: computer.name })}`));
      h.skip('the detail display map, tile labels and tile selection', 'the computer reports fewer than two displays');
    }
    const previewUpdates = await a.v(`(() => {
      const devices = d.devices();
      const current = devices.find((x) => x.id === d.deviceId());
      const heading = document.querySelector('.heading');
      const buttons = [...document.querySelectorAll(${lit(preview.buttons)})];
      const images = buttons.map((button) => button.querySelector('img'));
      buttons[0].focus();
      d.serverSays({ type: 'devices', devices: [...devices, { id: 'another-computer', name: 'Another computer' }] });
      const skipped = document.querySelector('.heading') === heading;
      d.serverSays({ type: 'devices', devices: devices.map((x) => x === current ? { ...x, name: 'Updated computer' } : x) });
      const redrawn = document.querySelector('.heading .title-text').textContent === 'Updated computer';
      const updatedImages = document.querySelectorAll(${lit(`${preview.buttons} img`)});
      const sameImages = updatedImages.length === images.length && images.every((img, i) => img === updatedImages[i]);
      const stillFocused = document.activeElement === buttons[0];
      d.serverSays({ type: 'devices', devices });
      buttons[0].blur();
      return { skipped, redrawn, sameImages, stillFocused };
    })()`);
    h.check('detail skips a device update that only concerns another computer', previewUpdates.skipped);
    h.check('detail redraws the heading after a device update and keeps the preview images and button focus', previewUpdates.redrawn && previewUpdates.sameImages && previewUpdates.stillFocused);
    await a.shot('detail-wide', 1440, 900);
    await a.shot('detail-portrait', 390, 844);
    await a.metrics(1440, 900);

    console.log(`      setup timing: ${await a.eval(`(async () => {
      const out = []; let t = performance.now();
      const lap = (k) => { out.push(k + '=' + Math.round(performance.now() - t)); t = performance.now(); };
      const pc = new RTCPeerConnection(); lap('newPC');
      pc.addTransceiver('video', { direction: 'recvonly' }); pc.createDataChannel('x'); lap('addTransceiver');
      await pc.createOffer(); lap('createOffer');
      pc.close();
      return out.join(' ');
    })()`)}`);
    // A computer that has never trusted a device takes the account's device list as it is, once:
    // this first device just works. Clicking the picture takes over.
    const t0 = Date.now();
    // Select a secondary tile when possible to distinguish its click from the default display.
    const selectedIndex = multi ? Math.max(0, displays.findIndex((d) => !d.primary)) : 0;
    const selected = displays[selectedIndex];
    await a.eval(`document.querySelectorAll(${lit(preview.buttons)})[${selectedIndex}].click()`);
    await a.until(`!!s && !!s.info().connection`, 'peer connection created');
    await a.v(`s.startTrace()`);
    await a.until(`s && s.info().connection === 'connected'`, 'peer connection');
    const connectMs = Date.now() - t0;
    console.log(`      browser timeline: ${await a.v(`s.trace()`)}`);
    await a.until(`s.info().w > 0`, 'first decoded frame').catch(async (e) => {
      console.log(`      stats at failure: ${JSON.stringify(await a.v(`s.stats()`))}`);
      throw e;
    });
    h.check('video starts', true, `connected in ${connectMs} ms, first frame in ${Date.now() - t0} ms`);
    const displayKey = lit(`deskway.display.${computer.id}`);
    if (multi) {
      await a.until(`s.info().display === ${lit(selected.id)}`, 'the display selected on the detail map');
      h.check('clicking a display tile starts its display and remembers the choice', await a.eval(`localStorage.getItem(${displayKey}) === ${lit(selected.id)}`));
    } else {
      h.check('clicking the single preview starts a desktop session', await a.v(`s.info().device === ${lit(computer.id)} && s.info().w > 0`));
    }

    // The picture: sharper by default (the host is asked for 2 frames a second), switched from the
    // toolbar to smoother (24) and back, remembered in this browser, without reconnecting.
    const viewFps = `s.info().view && s.info().view.fps`;
    await a.until(`${viewFps} === 2`, 'the sharp picture asks for 2 frames a second');
    h.check('picture: sharper by default, the toolbar says Sharp', await a.v(`!localStorage.getItem('deskway.picture') && s.el.pictureBtn.textContent === ${q('tb.sharp')}`));
    await a.v(`s.el.pictureBtn.click()`);
    await a.until(`${viewFps} === 24`, 'smoother asks for 24');
    h.check('picture: Smooth from the toolbar asks for 24 frames a second at once, remembered, the session kept', await a.v(`localStorage.getItem('deskway.picture') === 'smooth' && s.el.pictureBtn.textContent === ${q('tb.smooth')} && s.info().connection === 'connected'`));
    await a.v(`s.el.pictureBtn.click()`);
    await a.until(`${viewFps} === 2`, 'back to sharper');

    // B23 picture in picture: nothing to press; the picture floats when the page goes to the
    // background (as the browser starts it) and is back in the page when the page is in front.
    h.check('picture in picture: no button for it in the toolbar', await a.eval(`![...document.querySelectorAll('.toolbar button')].some((b) => /picture.in.picture|mini window/i.test(b.textContent))`));
    if (await a.v(`document.pictureInPictureEnabled`)) {
      await a.send('Runtime.evaluate', { expression: `window.__deskway.session().pipEnter()`, userGesture: true });
      await a.until(`s.pipActive()`, 'the picture floats');
      h.check('picture in picture: floating, the session goes on', await a.v(`s.info().state === 'active'`));
      // Back in front.
      await a.eval(`document.dispatchEvent(new Event('visibilitychange'))`);
      await a.until(`!s.pipActive()`, 'the picture back in the page');
      h.check('picture in picture: back in front, the picture is in the page again', await a.v(`!document.pictureInPictureElement && s.info().state === 'active'`));
    }
    await a.until(`s.info().input === 'open'`, 'input channel');
    h.check('input channel opens', true);
    h.check('the session uses a computer-key MAC', await a.v(`s.info().auth === 'host-mac'`));
    h.check('a new computer accepts the account\'s first device without scanning anything', true);

    // A new session to the same computer uses a fresh offer proof.
    await a.eval(`history.back()`);
    await a.until(`!s && ${detail} && d.devices().some((d) => d.id === ${lit(computer.id)} && !d.controller)`, 'back at the computer page with the computer free');
    h.check('browser Back ends the session and returns to its computer page', true);
    if (multi) {
      h.check('the detail map marks the remembered tile', await a.eval(`
        document.querySelectorAll('.display-tile.chosen').length === 1 &&
        document.querySelector('.display-tile.chosen img')?.dataset.screenThumb === ${lit(`${computer.id}|${selected.id}`)}`));
    }
    await a.eval(`history.back()`);
    await a.until(`d.view() === 'list' && !!document.querySelector('.card-open')`, 'back at the computer list');
    h.check('browser Back from the computer page returns to the list', true);
    await a.eval(`document.querySelector('.card-open').click()`);
    await a.v(`d.open(${lit(computer.id)})`);
    await a.until(`s && s.info().connection === 'connected' && s.info().input === 'open' && s.info().auth === 'host-mac'`, 'reconnected');
    h.check('connecting again uses a fresh proof', true);
    await a.until(`s.info().w > 0`, 'video after reconnecting');

    // Displays: the host lists them; switching changes the picture and is remembered.
    await a.until(`s.info().displays.length > 0 && !!s.info().display`, 'display list from the host');
    const sessionDisplays = await a.v(`s.info().displays.map((d) => d.id).sort()`);
    h.check('the session reports the same displays as the computer list', JSON.stringify(sessionDisplays) === JSON.stringify(displays.map((d) => d.id).sort()));
    h.check('the display button shows only with several displays', await a.v(`s.el.displayBtn.hidden`) === !multi);
    if (multi) {
      const first = await a.v(`s.info().display`);
      h.check('reconnecting restores the display selected on the detail map', first === selected.id);
      const size = `s.info().w + 'x' + s.info().h`;
      const before = await a.v(size);
      await a.v(`s.el.displayBtn.click()`);
      await a.until(`document.querySelectorAll('.display-btn').length === ${displays.length}`, 'display panel');
      await a.shot('session-displays', 1440, 900);
      await a.metrics(1440, 900);
      await a.eval(`document.querySelector('.display-btn:not(.current)').click()`);
      const target = displays.find((d) => d.id !== first);
      await a.until(`s.info().display === ${lit(target.id)}`, 'host switched display');
      const frames = await a.v(`s.stats().then((x) => x.decoded)`);
      await a.v(`s.keyframe()`);
      await a.until(`(await s.stats()).decoded > ${frames} && Math.abs(s.info().w / s.info().h / ${target.w / target.h} - 1) < 0.01`, 'video follows the display', 8000);
      h.check('switching display brings a new frame with its aspect ratio', true, `${before} -> ${await a.v(size)} (display ${target.w}x${target.h})`);
      h.check('the choice is remembered for this computer', await a.v(`localStorage.getItem(${displayKey}) === s.info().display`));
      await a.v(`s.chooseDisplay(${JSON.stringify(first)})`);
      await a.until(`s.info().display === ${JSON.stringify(first)} && ${size} === ${JSON.stringify(before)}`, 'back on the first display', 8000);
      h.check('switching back restores the first display', true);
    } else {
      h.skip('the session display picker, switching and restoring a display choice', 'the computer reports fewer than two displays');
    }
    await viewSizes(h, a);
    // Pointer: the host stops drawing it into the video and reports it instead.
    if (caps.includes('desk')) {
      const point = await a.eval(`(() => {
        const rectangle = document.querySelector('.desktop-surface video').getBoundingClientRect();
        return { x: rectangle.x + rectangle.width / 2, y: rectangle.y + rectangle.height / 2 };
      })()`);
      await a.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await a.until(`s.info().pointer.active`, 'pointer reports from the host', 5000).then(
        () => h.check('the host reports the pointer to the browser', true),
        () => h.check('the host reports the pointer to the browser', false));
      console.log(`      pointer shape received: ${await a.v(`s.info().pointer.shape || 'not yet (only sent when the pointer changes)'`)}`);
    } else {
      h.skip('the host reports the pointer to the browser', 'the computer does not announce the cursor capability');
    }
    await a.shot('session-wide', 1440, 900);
    h.check('a computer shows no floating keyboard by itself: its physical keys go straight through', await a.eval(`!document.querySelector('.keypad')`));
    await a.clickText('.toolbar button', t('tb.keyboard'));
    h.check('the "Keyboard" button opens the floating keyboard on a computer too', await a.eval(`!!document.querySelector('.keypad')`));
    await a.shot('session-keyboard-wide', 1440, 900);
    await a.clickText('.toolbar button', t('tb.keyboard'));
    await a.metrics(1440, 900);

    // ---- full screen ----
    // requestFullscreen needs a user gesture, which only this evaluate flag can supply here.
    const fullClick = `[...document.querySelectorAll('.toolbar button')].find(b => b.textContent.includes(${q('tb.full')})).click()`;
    await a.send('Runtime.evaluate', { expression: fullClick, userGesture: true, awaitPromise: true });
    await a.until(`document.fullscreenElement && s.info().full`, 'fullscreen on');
    h.check('fullscreen: the screen fills the whole page', await a.eval(`(() => { const s = document.querySelector('.stage').getBoundingClientRect(); return s.width === innerWidth && s.height === innerHeight; })()`));
    h.check('fullscreen: session stays connected', await a.v(`s.info().connection === 'connected' && s.info().w > 0`));
    // In the middle of the top edge, as in a window.
    const middle = (sel) => `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1 && r.top >= 0 && r.top < 10; })()`;
    const box = (sel) => a.eval(`JSON.stringify(document.querySelector('${sel}').getBoundingClientRect())`);
    h.check('fullscreen: the toolbar\'s tab is in the middle of the top edge', await a.eval(middle('.toolbar-tab')), await box('.toolbar-tab'));
    await a.eval(`document.querySelector('.toolbar-tab').click()`);
    await a.until(`document.querySelector('.toolbar.shown')`, 'toolbar slides in');
    await sleep(250);
    await a.shot('session-fullscreen', 1440, 900);
    h.check('fullscreen: the toolbar can be brought back, in the middle of the top edge', await a.eval(middle('.toolbar')), await box('.toolbar'));
    const toolbarAway = `(() => { const t = document.querySelector('.toolbar'); return !t.classList.contains('shown') && t.getBoundingClientRect().bottom <= 0; })()`;
    // Using a button (it keeps focus) must not pin the toolbar over the screen.
    await a.clickText('.toolbar button', t('clip.name'));
    await sleep(300);
    h.check('fullscreen: panels open in the middle too, under the toolbar', await a.v(`(() => { const r = s.el.panels.getBoundingClientRect(), t = document.querySelector('.toolbar').getBoundingClientRect(); return r.width > 0 && Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1 && r.top >= t.bottom; })()`), await box('.panels'));
    h.check('fullscreen: the toolbar stays while being used', await a.eval(`document.querySelector('.toolbar').classList.contains('shown')`));
    await a.until(toolbarAway, 'toolbar hides after a button is used', 4000);
    h.check('fullscreen: the toolbar hides by itself after a button is used', true);
    await a.clickText('.toolbar button', t('clip.name'));
    await a.v(`s.showToolbar()`);
    await a.until(`document.querySelector('.toolbar.shown')`, 'toolbar shown again');
    // Exercise the browser's click without sending it to the remote desktop.
    await a.v(`(s.record(), s.dropMoves(true))`);
    try {
      await click(a, await a.v(`(() => { const r = s.el.stage.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height * 0.7]; })()`));
    } finally {
      await a.v(`s.stopRecording()`);
    }
    await sleep(400);
    h.check('fullscreen: touching the screen hides the toolbar at once', await a.eval(toolbarAway));
    await a.v(`s.showToolbar()`);
    await a.until(toolbarAway, 'toolbar hides when left alone', 5000);
    h.check('fullscreen: the toolbar hides by itself when left alone', true);
    await a.v(`s.confirmLeave()`);
    h.check('fullscreen: the disconnect question is visible in full screen', await a.eval(`!!document.fullscreenElement && document.fullscreenElement.contains(document.querySelector('.dialog'))`));
    await a.clickText('.dialog button', t('common.cancel'));
    await a.eval(`document.exitFullscreen()`);
    await a.until(`!document.fullscreenElement && !s.info().full`, 'browser exit leaves full mode');
    h.check('fullscreen: leaving by the browser (Esc) restores the page', true);

    await a.eval(`document.title = 'e2e'`);
    const s1 = await a.v(`s.stats()`);
    await sleep(10000);
    const s2 = await a.v(`s.stats()`);
    const kbps = Math.round(((s2.bytes - s1.bytes) * 8) / 10 / 1000);
    console.log(`      stats: ${s2.w}x${s2.h} route=${s2.route} decoder=${s2.decoder} decodeMs=${s2.decodeMs?.toFixed(2)} lost=${s2.lost} dropped=${s2.dropped} frames+${s2.decoded - s1.decoded} ${kbps} kbps over 10 s`);
    h.check('video is decoded', s2.decoded > 0, `${s2.decoded} frames`);

    // `old` is decided from the computer's control hello only: a pointer position before it
    // (the move channel can be first) says nothing about the version.
    await a.v(`s.forgetHello()`);
    await a.v(`s.fromHost({ t: 'cp', x: 0.5, y: 0.5, v: true, s: 0 })`);
    h.check('a pointer position before the hello ends nothing', await a.v(`!!s && s.info().state === 'active'`));
    await a.v(`s.fromHost({ t: 'hello', version: ${MIN_VERSION - 1}, caps: [] })`);
    await a.until(`!!document.querySelector('.dialog')`, 'update notice');
    h.check('a hello older than this page ends the session: the update notice', await a.eval(`document.querySelector('.dialog h2')?.textContent === ${q('update.computerTitle')}`) && await a.v(`!s`));
    // The notice closed: the areas after this one use the page.
    await a.eval(`document.querySelector('.dialog button')?.click()`);
    await a.until(`!document.querySelector('.dialog')`, 'update notice closed');
  },
};
