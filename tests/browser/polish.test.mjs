import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lit, words } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';
import { PROTOCOL_VERSION } from '../../web/static/js/proto.js';

const devices = [
  { id: 'online', name: 'Online workstation', online: true, version: PROTOCOL_VERSION, app: '0.2.1', vitals: { rtt: 24 } },
  { id: 'offline', name: 'Offline workstation', online: false, version: PROTOCOL_VERSION, app: '0.2.1', vitals: { rtt: 24 } },
  { id: 'update', name: 'Update available', online: true, version: PROTOCOL_VERSION - 1, app: '0.1.3', vitals: { rtt: 96 } },
];

test('P1 computer update is an overlay inside the screen thumbnail', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.eval(`fixture.showDevices(${lit(devices)})`);
  const measured = await page.eval(`(() => {
    const notes = [...document.querySelectorAll('.card .computer-update')];
    const [note] = notes;
    const thumb = note.parentElement.querySelector('.thumb-inner').getBoundingClientRect();
    const badge = note.getBoundingClientRect();
    return {
      count: notes.length, text: note.textContent,
      inScreen: badge.left >= thumb.left && badge.right <= thumb.right &&
        badge.top >= thumb.top && badge.bottom <= thumb.bottom,
      bottomInset: thumb.bottom - badge.bottom,
      inStatus: !!note.closest('.computer-status'),
      imageLoaded: note.parentElement.querySelector('img').naturalWidth > 0,
    };
  })()`);
  assert.deepEqual(measured, {
    count: 1, text: words('update.computerTitle'), inScreen: true, bottomInset: 8,
    inStatus: false, imageLoaded: true,
  });
});
