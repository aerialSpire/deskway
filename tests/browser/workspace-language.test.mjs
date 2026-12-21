import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, pickLang } from '../browser-input.mjs';
import { centre, tap } from '../e2e/harness.mjs';
import { controlsOf, openFolder, visible, capture, settle, clickSteady, launch } from './harness.mjs';

test('changing language keeps the open folder, input and terminal', async t => {
  const { page, loadTerminalTool } = await launch(t);
  for (const phone of [false, true]) {
    await page.metrics(phone ? 390 : 1480, 844, phone, 1);
    await loadTerminalTool('en', { portrait: phone });
    const press = controlsOf(page, phone);
    if (phone) await press('.terminal-portrait-row .list-row');
    await page.until(visible('.pane.focused .xterm'), 'live terminal');
    await page.eval("window.terminal = document.querySelector('.pane.focused .xterm'); window.channels = controllerShell.terminalChannels");
    if (phone) await press('.terminal-portrait-title .title-back');
    await openFolder(page);
    await press('.view-card .files-bar [aria-label=Search]');
    await page.send('Input.insertText', { text: 'draft' });
    await page.eval("window.field = document.querySelector('.view-card .files-search input')");
    await page.until(visible('.transfer-feedback .x-name'), 'search in progress');
    const path = () => page.eval(`[...document.querySelectorAll('.view-card .files-path button')].map(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return [x, y, width, height];
    })`);
    await settle(page);
    const bounds = await path();
    for (const lang of ['zh-Hans', 'zh-Hant', 'en']) {
      await pickLang(page, lang, press);
      await settle(page);
      assert.deepEqual(await page.eval(`import('/js/core/i18n.js').then(({ t }) => {
        const bar = document.querySelector('.view-card .files-bar');
        return [bar.innerText.includes(t('files.places')), bar.innerText.includes('projects'),
          bar.querySelector('.files-zoom').ariaLabel === t('files.zoom'), field.ariaLabel === t('files.search'),
          field.isConnected && field.value, controllerShell.terminalChannels === channels];
      })`), [true, true, true, true, 'draft', true], lang);
      assert.deepEqual(await path(), bounds, 'breadcrumb positions in ' + lang);
      await capture(page, 'mounted-' + lang + '-' + phone);
      assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) => {
        const tasks = document.querySelector('.transfer-feedback');
        const toggle = document.querySelector('.transfer-trigger');
        const label = t('files.transfer.list', { n: 1 });
        return toggle.ariaLabel === label && toggle.dataset.tip === t('files.transfer.title')
          && tasks.innerText.includes(t('files.search'))
          && tasks.innerText.includes(t('common.loading')) && document.querySelector('.files-surface [data-state=loading] p').textContent === t('common.loading');
      })`), 'the running search follows the language');
      if (phone) {
        const signal = '.workspace-heading .connection-status';
        const [x, y] = await centre(page, signal);
        assert.ok(await page.eval(`document.querySelector('${signal}').contains(document.elementFromPoint(${x}, ${y}))`), 'transfer leaves the signal reachable');
      }
    }
    await press('.app-bar-settings');
    await page.until(visible('#setting-language-label'), 'language row');
    await press('[aria-labelledby^=setting-language-label]');
    await clickSteady(page, "document.querySelectorAll('.menu:popover-open .menu-item')[1]", phone ? tap : click);
    await page.until("document.documentElement.lang === 'zh-Hans'", 'Settings language');
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      document.querySelector('#restore').innerText === t('terminal.restore') &&
      document.querySelector('[data-page=settings] .title-text').innerText === t('terminal.settings') && controllerShell.terminalChannels === channels)`));
    await press('[data-page=settings] .title-back');
    await page.until(visible('.view-card .files-bar'), 'return to folder');
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      document.querySelector('.view-card .files-zoom').ariaLabel === t('files.zoom') && controllerShell.terminalChannels === channels)`));
    // Portrait parks the terminal outside the DOM until it is selected again.
    await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: 'terminal' }))");
    if (phone) await press('.terminal-portrait-row .list-row');
    await page.until(visible('.pane.focused .xterm'), 'return to live terminal');
    assert.ok(await page.eval("terminal === document.querySelector('.pane.focused .xterm') && controllerShell.terminalChannels === channels"));
    assert.deepEqual(page.errors, []);
  }
});

test('the mounted desktop and text input follow the app language', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1480, 844);
  await loadTerminalTool();
  await page.eval("import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'open', tool: 'desktop', computer: 'first' }))");
  await page.until(visible('.session .stage'), 'desktop');
  await page.eval("window.screenView = document.querySelector('.session .stage').closest('.session')");
  for (const lang of ['zh-Hans', 'en']) {
    await pickLang(page, lang);
    await capture(page, 'mounted-desktop-' + lang);
    assert.ok(await page.eval(`import('/js/core/i18n.js').then(({ t }) =>
      screenView.isConnected && screenView.ariaLabel === t('terminal.desktop') &&
      screenView.querySelector('.stage').ariaLabel === t('session.screen') &&
      screenView.querySelector('.text-box').ariaLabel === t('session.textBox'))`), 'mounted desktop and text input');
  }
  assert.deepEqual(page.errors, []);
});
