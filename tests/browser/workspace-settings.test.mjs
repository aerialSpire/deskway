import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lit, words } from '../e2e/harness.mjs';
import { keyboardOf } from '../browser-input.mjs';
import { componentInput, controlsOf, workspaceModes, visible, capture, settle, clickSteady, emulateTitleBar, insets, launch } from './harness.mjs';

test('shortcut heading and Restore defaults align with the list', { timeout: 180000 }, t => workspaceModes(t, async ({ page, mode }) => {
  await page.eval("import('/js/frames/workspace/open.js').then(m => m.openSettings())");
  await page.until(visible('[data-page=settings] #shortcuts .setting-row span'), 'shortcut settings');
  await page.eval('new Promise(requestAnimationFrame)');
  const edges = await page.eval(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const button = rect('#restore'), card = rect('#shortcuts .list');
    document.querySelector('#restore').scrollIntoView({ block: 'center' });
    return [button.bottom < card.top, button.right - card.right,
      rect('#shortcuts h3').left + parseFloat(getComputedStyle(document.querySelector('#shortcuts h3')).paddingLeft)
      - rect('#shortcuts .setting-row span').left];
  })()`);
  assert.deepEqual(edges, [true, 0, 0], mode);
  await capture(page, 'settings-' + mode);
}));

test('Restore defaults resets the recorded binding and keeps the selected text size', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool();
  const open = async () => {
    await clickSteady(page, "document.querySelector('.app-bar-settings')");
    await page.until(visible('#restore'), 'shortcuts');
  };
  await open();
  const { scrollAndPress: press } = componentInput(page, false);
  const values = () => page.eval("[document.querySelector('#shortcuts button').textContent, document.querySelector('#settings .stepper output').value]");
  const [binding, size] = await values();
  await press('#settings .stepper button:last-child');
  await press('#shortcuts button');
  const keyboard = keyboardOf(page);
  await keyboard.press('ControlLeft', true);
  await keyboard.key('KeyQ');
  await keyboard.press('ControlLeft', false);
  const larger = String(Number(size) + 1);
  assert.deepEqual(await values(), ['Ctrl+Q', larger]);
  await capture(page, 'custom-binding');
  await press('#restore');
  await press('[data-page=settings] .title-back');
  await page.until(visible('.pane.focused'), 'workspace');
  await open();
  assert.deepEqual(await values(), [binding, larger]);
  await page.eval("document.querySelector('#restore').scrollIntoView({ block: 'center' })");
  await capture(page, 'restored-binding');
});

test('a blocked workspace module offers a fresh document from Settings', async t => {
  const { page, loadControllerWindows } = await launch(t);
  await page.metrics(390, 800, true, 1);
  await loadControllerWindows();
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['*/js/frames/workspace/page.js*'] });
  await page.eval("window.faults = []; addEventListener('unhandledrejection', e => faults.push(String(e.reason)))");
  const press = controlsOf(page, true);
  await press('.app-bar-settings');
  const retry = '[data-page=settings] .empty-actions button';
  await page.until(`faults.length || ${visible(retry)}`, 'module failure');
  assert.deepEqual(await page.eval('faults'), []);
  assert.ok(await page.eval(`document.querySelector('#app').innerText.includes(${lit(words('boot.startFailed'))})`));
  await capture(page, 'settings-import');
  await page.send('Network.setBlockedURLs', { urls: [] });
  await press(retry);
  await page.until("!window.faults && !!window.controllerShell", 'fresh document');
  if (await page.eval("!!document.querySelector('[data-page=list]')")) await press('.app-bar-settings');
  await page.until(visible('#restore'), 'settings recovered');
});

test('the account layout choice returns keyboard focus to its trigger', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 844);
  await emulateTitleBar(page, { overlay: true });
  await loadTerminalTool('en', { example: 'deferred' });
  await page.until("!!controllerShell.pendingOpen && !!document.querySelector('.pane .terminal-opening')", 'terminal opening');
  await insets(page, { right: 138, height: 40 });
  const keyboard = keyboardOf(page);
  for (const layout of ['portrait', 'landscape']) {
    await clickSteady(page, "document.querySelector('.app-bar-account')");
    const choice = `import('/js/core/i18n.js').then(({ t }) =>
      document.activeElement.innerText === t('terminal.layout.switch.${layout}'))`;
    const count = await page.eval("document.querySelectorAll('.menu:popover-open .menu-item').length");
    for (let i = 0; i < count && !await page.eval(choice); i++) {
      await keyboard.key('Tab');
    }
    assert.ok(await page.eval(choice), 'Tab reaches the layout choice');
    if (layout === 'portrait') {
      await page.eval('controllerShell.pendingOpen()');
      await page.until("!document.querySelector('.pane .terminal-opening')", 'terminal attached');
      await settle(page);
      assert.ok(await page.eval(choice), 'the opening terminal leaves focus in the account menu');
      await capture(page, 'layout-attached');
    }
    await keyboard.key('Space');
    await page.until(`document.documentElement.dataset.layout === '${layout}'`, layout, 3000);
    const focus = layout === 'portrait' ? '.terminal-portrait-title .title-back' : '.app-bar-account';
    assert.ok(await page.eval(`document.activeElement.matches('${focus}')`), focus);
    await capture(page, 'layout-' + layout);
    if (layout === 'portrait') await clickSteady(page, `document.querySelector('${focus}')`);
  }
});
