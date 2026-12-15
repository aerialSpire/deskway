import assert from 'node:assert/strict';
import { test } from 'node:test';
import { click, hover, keyboardOf } from '../browser-input.mjs';
import { lit, tap } from '../e2e/harness.mjs';
import { clickSteady, launch, settle, sidebarComputer, workspaceModes } from './harness.mjs';

test('computer navigation, disclosure and menu keep independent targets and keyboard focus', async t => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  await loadTerminalTool('en');
  const row = sidebarComputer('first');
  const button = `document.querySelector('${row} .side-fold')`;
  await page.until(button + '?.ariaExpanded === "true"', 'computer has children');
  await page.eval("document.fonts.ready.then(() => true)");
  await settle(page);
  const columns = () => page.eval(`[...document.querySelectorAll('${row} .side-name, ${row} .side-state')]
    .map(el => [el.offsetLeft, el.offsetWidth])`);
  const resting = await columns();
  await hover(page, row);
  await settle(page);
  assert.deepEqual(await columns(), resting, 'revealing actions keeps the name and connection columns still');
  const gap = await page.eval(`(() => {
    const actions = document.querySelector('${row} .side-actions');
    const left = actions.querySelector('.side-action').getBoundingClientRect();
    const right = actions.querySelector('.dropdown').getBoundingClientRect();
    return [(left.right + right.left) / 2, left.top + left.height / 2];
  })()`);
  await click(page, gap);
  assert.equal(await page.eval(button + '.ariaExpanded'), 'true');
  assert.ok(await page.eval(`document.querySelector('${row} .side-press').ariaCurrent === 'true'`));
  await clickSteady(page, button);
  assert.equal(await page.eval(button + '.ariaExpanded'), 'false');
  assert.equal(await page.eval(`document.querySelector('${row} .side-press').ariaCurrent`), 'true');
  await page.eval(button + '.focus()');
  await keyboardOf(page).key('Enter');
  assert.equal(await page.eval(button + '.ariaExpanded'), 'true');
  assert.ok(await page.eval('document.activeElement === ' + button));
  await clickSteady(page, `document.querySelector('${row} .side-actions .dropdown > button')`);
  assert.ok(await page.eval("!!document.querySelector('.menu:popover-open')"));
  assert.equal(await page.eval(button + '.ariaExpanded'), 'true');
});

// Observe the transitions in the click task, including on a busy browser that
// might paint only the last frame. Sample the real layout halfway through.
async function exercisePair({ page, phone, mode }, name, selector) {
  const buttons = `[...document.querySelectorAll(${lit(selector)})].filter(b =>
    b.offsetWidth && document.getElementById(b.getAttribute('aria-controls')).offsetHeight)`;
  await page.until(buttons + '.length >= 2', name + ' has two populated sections');
  await settle(page);
  const heights = await page.eval(`(() => {
    window.pair = ${buttons}.slice(0, 2).map(button => {
      const body = document.getElementById(button.getAttribute('aria-controls'));
      const read = () => [body.getBoundingClientRect().height, Number(getComputedStyle(body).opacity)];
      return { button, body, read };
    });
    return pair.map(({ read }) => read()[0]);
  })()`);
  for (const reduced of [false, true]) {
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: mode.split('-').at(-1) },
      { name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' },
    ] });
    const open = [true, true];
    for (const index of [0, 1, 0, 1]) {
      open[index] = !open[index];
      await page.eval(`(() => {
        const { button, body, read } = pair[${index}];
        button.scrollIntoView({ block: 'nearest' });
        window.sample = null;
        button.addEventListener('click', () => {
          const animations = body.getAnimations();
          for (const a of animations) a.currentTime = a.effect.getComputedTiming().duration / 2;
          window.sample = { mid: read(), count: animations.length };
        }, { once: true });
      })()`);
      await clickSteady(page, 'pair[' + index + '].button', phone ? tap : click);
      await page.until('!!window.sample', name + ' pressed');
      const result = await page.eval(`(async () => {
        await Promise.all(pair[${index}].body.getAnimations().map(a => a.finished));
        return { ...sample, states: pair.map(({ read, body, button }) =>
          [read()[0], body.inert, button.ariaExpanded]) };
      })()`);
      const detail = JSON.stringify({ mode, name, heights, reduced, open, result });
      const { mid: [height, opacity], count, states } = result;
      if (reduced) {
        assert.equal(count, 0, detail);
        assert.equal(height, states[index][0], detail);
      } else {
        assert.ok(height > 0 && height < heights[index] && opacity > 0 && opacity < 1, detail);
      }
      states.forEach(([h, inert, expanded], i) => {
        assert.ok(Math.abs(h - (open[i] ? heights[i] : 0)) < .5, detail);
        assert.equal(inert, !open[i], detail);
        assert.equal(expanded, String(open[i]), detail);
      });
    }
  }
}

test('sidebar and portrait sections fold independently in every tool', { timeout: 480000 }, t =>
  workspaceModes(t, async context => {
    const { page, phone, press, mode } = context;
    const open = tool => page.eval(`import('/js/frames/workspace/page.js').then(m => m.openWorkspace({ type: 'tool', tool: '${tool}' }))`);
    await open('terminal');
    await page.until('document.querySelectorAll(".group-sidebar-row, .terminal-portrait-row").length >= 3', 'terminal lists');
    await page.eval(`import('/js/frames/app/state.js').then(({ state, setDevices }) => {
      const displays = [0, 1].map(x => ({ id: String(x), w: 800, h: 600, x, y: 0 }));
      setDevices(state.devices.map(d => ({ ...d, displays })));
      controllerShell.list('first', { rows: [
        { id: 1, status: { plugin: 'Claude Code', state: 'working' } },
        { id: 2, status: { plugin: 'Codex', state: 'waiting' } },
      ] });
    })`);
    const pair = (name, selector) => exercisePair(context, name, selector);
    for (const [tool, list] of [['terminal', '.terminal-portrait-computer'], ['desktop', '.screen-wall'],
      ['files', '.drives']]) {
      if (tool !== 'terminal') await open(tool);
      await settle(page);
      const computers = phone ? list + ' .computer-fold' : '#group-sidebar .side-fold[aria-expanded]';
      await pair(tool, computers);
      if (!phone && tool === 'desktop') {
        await press(sidebarComputer('first') + ' .side-press');
        await page.until("!!document.querySelector('[data-tool-area=desktop] .view-single:not([hidden])')", 'desktop selected');
        assert.equal(await page.eval("document.querySelectorAll('#group-sidebar .computer-body[inert]').length"), 0);
      }
      if (phone) {
        if (tool === 'terminal') await pair('portrait groups', '.terminal-portrait-disclosure');
        continue;
      }
      assert.equal(await page.eval("document.querySelectorAll('#group-sidebar .computer-fold').length"), 0);
      if (tool === 'terminal') {
        await pair('terminal groups', '[data-group] .group-sidebar-toggle');
        await press('#group-view-mode');
        await pair('terminal statuses', '[data-status] .group-sidebar-toggle');
        await press('#group-view-mode');
      }
      await press('#group-toggle');
      await settle(page);
      if (tool === 'terminal') await pair(tool + ' compact', '#group-sidebar .side-press[aria-expanded]');
      else assert.equal(await page.eval(`document.querySelectorAll('${computers}').length`),
        0, mode + ' ' + tool + ' compact shortcuts have no children');
      await press('#group-toggle');
      await settle(page);
    }
    assert.deepEqual(page.errors, []);
  }));
