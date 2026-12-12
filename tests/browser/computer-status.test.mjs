import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture, emulateTitleBar, insets, launch, visible } from './harness.mjs';

test('computer states across the lists, sidebar, cards, choices and tags', { timeout: 120000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const portrait of [false, true]) for (const overlay of [false, true]) for (const theme of ['light', 'dark']) {
    const clear = await emulateTitleBar(page, { overlay });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await page.metrics(...(portrait ? [390, 844] : [1280, 800]), portrait, 1);
    await loadTerminalTool('en', { portrait });
    if (overlay) await insets(page, { x: 0, right: 138, height: 40 });
    const mode = [portrait ? 'portrait' : 'landscape', overlay ? 'caption' : 'page', theme].join('-');
    for (const [tool, selector] of [
      ['terminal', portrait ? '.terminal-portrait-computer-title small' : '.side-row[data-computer="first"] .side-state'],
      ['desktop', '.screen-wall [data-computer="first"] small'],
      ['files', '.drives [data-computer="first"] small'],
      ['ai', '.ai-control[data-computer="first"] small'],
    ]) {
      await page.eval(`import('/js/frames/workspace/open.js').then(({ openWorkspace }) => openWorkspace({ type: 'tool', tool: '${tool}' }))`);
      await page.until(visible(selector), mode + ' ' + tool);
      await capture(page, 'state-' + mode + '-' + tool);
      if (overlay || theme === 'dark') continue;
      const failures = await page.eval(`(async () => {
        const { pageComputers: source } = await import('/js/session/computers.js');
        const { t } = await import('/js/core/i18n.js');
        const { computerItem, computerTag, labelComputerTag } = await import('/js/ui/terminal/picker.js');
        const { statusLine } = await import('/js/pages/common.js');
        const link = source.link('first'), original = link.status, failures = [];
        for (const [status, key] of [
          [{ state: 'offline' }, 'status.offline'], [{ state: 'idle' }, 'status.idle'],
          [{ state: 'connecting' }, 'route.connecting'], [{ state: 'reconnecting' }, 'route.reconnecting'],
          [{ state: 'locked' }, 'workspace.locked'], [{ state: 'locked', account: 'user' }, 'workspace.locked'],
          [{ state: 'blocked', reason: 'old' }, 'update.required'], [{ state: 'blocked', reason: 'auth' }, 'status.signInNeeded'],
          [{ state: 'failed' }, 'session.cantConnect'], [{ state: 'ready' }, 'route.connected'],
          [{ state: 'ready', rtt: 12, bars: 4 }], [{ state: 'ready', stale: true }], [{ state: 'ready', kept: true }],
        ]) {
          link.setStatus(status);
          const computer = source.computers.find(c => c.id === 'first');
          const tag = computerTag();
          labelComputerTag(tag, computer);
          if (key && !tag.title.includes(t(key))) failures.push(['tag', key, tag.title]);
          const places = { heading: document.querySelector('${selector}'), card: statusLine(computer, () => {}),
            detail: statusLine(computer), choice: computerItem((name, run, options) => options.hint, computer) };
          for (const [place, el] of Object.entries(places)) {
            if (key ? !el?.textContent.includes(t(key)) : !el?.querySelector('.lat[role="button"]'))
              failures.push([place, key || status, el?.textContent]);
          }
        }
        link.setStatus(original);
        return failures;
      })()`);
      assert.deepEqual(failures, [], mode + ' ' + tool + ' ' + JSON.stringify(failures));
    }
    await clear();
  }
});
