import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openRelayComputer } from '../e2e/relay.test.mjs';
import { launch } from './harness.mjs';

test('relay setup opens a computer already kept connected', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await loadControllerWindows();
  await page.until("import('/js/session/computers.js').then(({ pageComputers }) => pageComputers.link('first').status.state === 'ready')", 'ready');
  await openRelayComputer(page);
  assert.equal(await page.eval("import('/js/frames/app/state.js').then(({ state }) => state.deviceId)"), 'first');
});
