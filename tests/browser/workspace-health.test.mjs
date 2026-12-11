import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lit, words } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';

for (const theme of ['light', 'dark']) {
  test(`workspace content remains usable during path loss in the ${theme} theme`, { timeout: 30_000 }, async (t) => {
    const { page, load } = await launch(t);
    const view = 'fixture.launchSession';
    const lost = async () => {
      await page.eval(`${view}.connection.setState('recovering')`);
      await page.until(`${view}.toolbar.routeText.textContent === ${lit(words('route.reconnecting'))}`, 'reconnecting in toolbar');
      assert.equal(await page.eval("!!document.querySelector('.stage .terminal-opening')"), false);
    };
    const recover = () => page.eval(`${view}.connection.setState('active')`);
    const appearance = () => page.eval(`import('/js/appearance.js').then(({ browserAppearance }) => browserAppearance().set(${lit(theme)}))`);

    await load();
    await appearance();
    await page.eval('fixture.launchFromDetail([])');
    await page.until("fixture.launchFrames.some(({ message }) => message.t === 'open')", 'terminal open');
    await page.eval(`fixture.launchTerminalMessage(${lit({ t: 'opened', id: 1, number: 1 })});
      fixture.launchTerminalOutput(${lit('Previous terminal output\r\n')});`);
    await page.until(`${view}.workspace.terminal.revealed`, 'terminal output revealed');
    const terminal = `${view}.workspace.terminal`;
    await page.until(`${terminal}.emulator.buffer.active.getLine(0).translateToString(true).startsWith('Previous')`, 'output drawn');
    await lost();
    assert.equal(await page.eval(`${terminal}.canSearch && ${terminal}.canType`), true);
    assert.equal(await page.eval(`${terminal}.emulator.select(0, 0, 8); ${terminal}.emulator.getSelection()`), 'Previous');
    await page.eval(`${terminal}.emulator.input('queued')`);
    assert.equal(await page.eval('fixture.launchInput.length'), 0);
    await recover();
    assert.equal(await page.eval('new TextDecoder().decode(Uint8Array.from(fixture.launchInput.at(-1)))'), 'queued');

    await load();
    await appearance();
    await page.eval(`fixture.launchFromDetail([], undefined, 'desktop')`);
    await page.until(`${view}.link.deskState === 'open'`, 'desktop seat ready');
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
    await page.until("fixture.launchChannels.has('file-manager')", 'file manager available');
    await page.eval(`fixture.openPanelFileManager(); ${view}.showView('files')`);
    await page.until("document.querySelector('.files-row')?.textContent.includes('notes.txt')", 'files listed');
    await lost();
    assert.equal(await page.eval(`document.querySelector('.files-row').textContent.includes('notes.txt') &&
      ${view}.workspace.files.refresh.disabled && !${view}.workspace.transfers.channel`), true);
    await recover();
    await page.until(`!!${view}.workspace.transfers.channel && !${view}.workspace.files.refresh.disabled`, 'file transfers resume');
  });
}
