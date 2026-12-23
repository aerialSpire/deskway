import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lit, words } from '../e2e/harness.mjs';
import { enterDetailTool, launch } from './harness.mjs';

test('a desktop with video but no first grant recovers its toolbar and input on the same channel', async (t) => {
  const { page, load } = await launch(t);
  await page.metrics(1280, 800, false);
  await load({ touch: false });
  await page.eval(`fixture.launchFromDetail([], undefined, 'desktop');
    const input = fixture.launchChannels.get('control');
    input.dispatchEvent = function (event) {
      if (JSON.parse(event.data).t !== 'desk-opened') return EventTarget.prototype.dispatchEvent.call(this, event);
      delete this.dispatchEvent;
      return true;
    };`);
  await enterDetailTool(page);
  await page.until("fixture.launchSession?.link.deskState === 'opening'", 'grant pending');
  await page.eval(`const frame = document.createElement('canvas');
    const stream = frame.captureStream();
    fixture.launchSession.video.show(stream);
    frame.getContext('2d').fillRect(0, 0, 100, 100);
    stream.getVideoTracks()[0].requestFrame();`);
  await page.until('fixture.launchSession.video.el.videoWidth > 0', 'picture before grant');
  const controls = `(() => {
    const s = fixture.launchSession;
    return [s.osk.button.disabled, s.clip.ui.button.disabled, s.send({ t: 'k', c: 'KeyA', d: true })];
  })()`;
  assert.deepEqual(await page.eval(controls), [true, true, false]);
  await page.until('fixture.launchSession.ready', 'automatic retry');
  assert.deepEqual(await page.eval(controls), [false, false, true]);
  assert.equal(await page.eval('fixture.launchSession.inputChannel === input'), true);
});

for (const theme of ['light', 'dark']) {
  test(`workspace content remains usable during path loss in the ${theme} theme`, { timeout: 30_000 }, async (t) => {
    const { page, load } = await launch(t);
    const view = 'fixture.launchSession';
    const link = 'fixture.launchLink';
    const lost = async () => {
      await page.eval(`${link}.connection.setState('recovering')`);
      // The computer's row in the sidebar beside the view says it, with the turning mark (landscape shows no signal in the
      // bar: the list beside the view does).
      await page.until(`(() => { const row = document.querySelector('#group-sidebar .side-row[data-computer="' + ${link}.device.id + '"]');
        return !!row && row.querySelector('.side-state').textContent === ${lit(words('sidebar.status.reconnecting'))}
          && row.querySelector('.computer-state').dataset.tip === ${lit(words('route.reconnecting'))} && !!row.querySelector('.side-state .spinner'); })()`, 'reconnecting in the sidebar');
      assert.equal(await page.eval("!!document.querySelector('.toast, .pane .terminal-opening')"), false);
    };
    const recover = () => page.eval(`${link}.connection.setState('active')`);
    const appearance = () => page.eval(`import('/js/core/appearance.js').then(({ browserAppearance }) => browserAppearance().set(${lit(theme)}))`);
    // The tool draws with WebGL: the output is there once the screen is revealed and nothing covers it.
    const shown = "!!document.querySelector('.pane .emulator:not(.unrendered)') && !document.querySelector('.pane .terminal-opening')";

    // Wide, with a mouse and keyboard: typing goes into the terminal's own text field.
    await page.metrics(1280, 800, false);
    await load({ touch: false });
    await appearance();
    await page.eval(`fixture.launchFromDetail(${lit([{ id: 1 }])})`);
    await enterDetailTool(page);
    await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'terminal open');
    await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 1, number: 1 })});
      fixture.launchTerminalOutput(${lit('Previous terminal output\r\n')});`);
    await page.until(shown, 'output drawn');
    // The computer's row keeps its place and size whatever the state, so nothing in the list moves.
    const box = () => page.eval(`JSON.stringify(document.querySelector('#group-sidebar .side-row[data-computer="' + ${link}.device.id + '"]').getBoundingClientRect())`);
    const ready = await box();
    await lost();
    assert.equal(await box(), ready, 'the list does not move while reconnecting');
    await page.eval("document.querySelector('.pane .xterm-helper-textarea').focus()");
    await page.send('Input.insertText', { text: 'queued' });
    assert.equal(await page.eval('fixture.launchInput.length'), 0);
    assert.equal(await page.eval(shown), true, 'the output stays readable');
    await recover();
    await page.until("fixture.launchInput.length > 0", 'typing goes once the path is back');
    assert.equal(await page.eval('new TextDecoder().decode(Uint8Array.from(fixture.launchInput.flat()))'), 'queued');

    await load();
    await appearance();
    await page.eval(`fixture.launchFromDetail([], undefined, 'desktop')`);
    await enterDetailTool(page);
    await page.until(`${view}?.link.deskState === 'open'`, 'desktop seat ready');
    await page.eval(`const frame = document.createElement('canvas');
      const paint = frame.getContext('2d');
      const stream = frame.captureStream();
      ${view}.video.show(stream);
      paint.fillStyle = 'orange';
      paint.fillRect(0, 0, frame.width, frame.height);
      stream.getVideoTracks()[0].requestFrame();`);
    await page.until(`${view}.video.el.videoWidth > 0`, 'desktop frame available');
    await lost();
    assert.deepEqual(await page.eval(`(() => {
      const s = ${view};
      const surface = s.desktopStage;
      return [s.video.held.hidden, getComputedStyle(s.video.held).filter, getComputedStyle(surface).cursor,
        s.send({ t: 'k', c: 'KeyA', d: true }), s.pointer.img.hidden];
    })()`), [false, 'brightness(0.58)', 'default', false, true]);

    await load();
    await appearance();
    await page.eval(`const dir = { path: [], stamp: 'fixture' };
      fixture.launchFromDetail([], undefined, 'files', { fileReply: ({ t }) => t === 'list'
        ? { t: 'listing', dir, rows: [{ entry: { name: btoa('notes.txt'), kind: 'file', size: 4 }, stamp: 'notes' }],
            count: 1, roots: false } : undefined });`);
    await enterDetailTool(page);
    await page.until("fixture.launchChannels.has('file-manager')", 'file manager available');
    await page.eval('fixture.openPanelFileManager()');
    await page.until("document.querySelector('.files-row')?.textContent.includes('notes.txt')", 'files listed');
    const refresh = `document.querySelector('[aria-label=${lit(words('files.refresh'))}]')`;
    await lost();
    assert.equal(await page.eval(`document.querySelector('.files-row').textContent.includes('notes.txt') && ${refresh}.disabled`), true);
    await recover();
    await page.until(`!${refresh}.disabled`, 'files work again');
  });
}
