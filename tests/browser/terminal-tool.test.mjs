import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keyboardOf } from '../browser-input.mjs';
import { LANGS, lit, WEB_TEXTS } from '../e2e/harness.mjs';
import { launch } from './harness.mjs';

const captureDirectory = process.env.DESKWAY_TERMINAL_SHOTS;
async function capture(page, name) {
  if (!captureDirectory) return;
  await mkdir(captureDirectory, { recursive: true });
  const { result } = await page.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(captureDirectory, name + '.png'), Buffer.from(result.data, 'base64'));
}

const click = (page, selector) => page.eval('document.querySelector(' + lit(selector) + ').click()');
const visible = (selector) => '!!document.querySelector(' + lit(selector) + ')';

async function emulateTitleBar(page, { overlay, mac = false }) {
  // CDP has no override for display-mode or the titlebar-area environment variables.
  const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'const originalMedia = window.matchMedia.bind(window); window.matchMedia = (query) => ' +
      'query === "(display-mode: window-controls-overlay)" ? Object.assign(new EventTarget(), { matches: ' +
      lit(overlay) + ' }) : originalMedia(query);' + (mac ? 'Object.defineProperties(navigator, {' +
        'userAgentData: { value: undefined }, platform: { value: "MacIntel" }, maxTouchPoints: { value: 0 } });' : ''),
  });
  return () => page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
}

async function insets(page, { x = 0, right, height }) {
  await page.eval('const root = document.documentElement; ' +
    'root.style.setProperty("--overlay-x", ' + lit(x + 'px') + '); ' +
    'root.style.setProperty("--overlay-height", ' + lit(height + 'px') + '); ' +
    'root.style.setProperty("--overlay-width", "calc(100vw - " + ' + lit((x + right) + 'px') + ' + ")");');
}

test('terminal tool scopes its sidebar, preserves disconnected panes, opens Files, and releases on close', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  const clickText = (selector, text) => page.clickText(selector, text.trim());
  await page.metrics(1280, 800);
  await loadTerminalTool();
  await page.until(visible('.pane .xterm'), 'first free terminal');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 1);
  assert.equal(await page.eval('document.querySelector(".tab-title > small").textContent'), 'deskway');
  assert.equal(await page.eval('document.querySelector(".pane-computer").textContent'), 'Workstation');
  await capture(page, 'first-terminal');

  await click(page, '.shell-computer-picker');
  await page.until('document.activeElement.matches(".shell-picker-menu input")', 'picker filter focus');
  await page.send('Input.insertText', { text: 'Check logs' });
  await capture(page, 'picker');
  const kb = keyboardOf(page);
  for (const [key, windowsVirtualKeyCode] of [['ArrowDown', 40], ['ArrowDown', 40], ['Enter', 13]]) {
    await kb.press(key, true, { key, windowsVirtualKeyCode });
    await kb.press(key, false, { key, windowsVirtualKeyCode });
  }
  await page.until('document.querySelectorAll(".tab").length === 2', 'second computer terminal');
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".tab")].map((tab) => JSON.parse(tab.dataset.tabId).filter((_, i) => i !== 1))'),
    [['first', 1], ['second', 1]]);
  await page.until(visible('.pane .xterm'), 'second emulator');
  await click(page, '.shell-computer-picker');
  assert.equal(await clickText('.shell-picker-computer', 'build-box'), true);
  assert.equal(await page.eval('document.querySelectorAll("#group-sidebar [data-group-terminal]").length'), 1);
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 2);

  const paneId = await page.eval('document.querySelector(".pane").dataset.paneId');
  await page.eval('controllerShell.online("second", false)');
  await page.until(visible('.pane[data-away] .shell-away:not([hidden])'), 'lost workspace');
  assert.equal(await page.eval('document.querySelector(".pane .emulator").inert'), true);
  assert.equal(await page.eval('document.querySelector(".pane .emulator .xterm") !== null'), true);
  await capture(page, 'away');
  await page.eval('controllerShell.online("second", true)');
  await page.until('document.querySelector(".pane").dataset.paneId === ' + lit(paneId) +
    ' && !document.querySelector(".pane").hasAttribute("data-away")', 'returned workspace');

  await page.eval('controllerShell.lock("second")');
  await page.until(visible('.workspace-access:not([hidden]) input'), 'locked workspace');
  await capture(page, 'locked');
  await page.eval('const field = document.querySelector(".workspace-access input"); field.value = "fixture"; field.form.requestSubmit()');
  await page.until('!document.querySelector(".workspace-access:not([hidden])")', 'unlocked workspace');
  assert.equal(await page.eval('controllerShell.events.filter(([, m]) => m.t === "workspace-unlock").map(([pc]) => pc).join()'), 'second');

  await click(page, '.pane [data-pane-action="pane_more"]');
  await capture(page, 'pane-menu');
  assert.equal(await clickText('.menu:not([hidden]) .menu-item', 'View files'), true);
  await page.until('document.querySelector(".shell-files .files-list")?.textContent.includes("README.md") && ' +
    'controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "list" && m.path?.at(-1) === btoa("deskway"))',
    'files in the working directory');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "resolve-terminal-path").map(([pc, m]) => [pc, m.id, m.text])'),
    [['second', 1, '.']]);
  await capture(page, 'files');
  await click(page, '.shell-files > .pane-label > button');

  await click(page, '.tab[aria-selected="true"] .tab-close');
  await page.until('document.querySelectorAll(".tab").length === 1', 'tab released');
  assert.equal(await page.eval('controllerShell.events.some(([, m]) => m.t === "end-terminal" || m.t === "terminate")'), false);
  assert.equal(await page.eval('controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "close")'), true);
  await click(page, '#group-sidebar .group-sidebar-row .terminal-actions button');
  assert.equal(await clickText('.menu:not([hidden]) .menu-item', 'End terminal'), true);
  await capture(page, 'end-confirmation');
  assert.ok(await page.eval('document.querySelector("#dialog-root .danger")'));
  await click(page, '#dialog-root .dialog-actions .danger');
  await page.until('!document.querySelector("#group-sidebar [data-group-terminal]")', 'terminal ended');
  assert.equal(await page.eval('controllerShell.events.some(([pc, m]) => pc === "second" && m.t === "end-terminal" && m.id === 1)'), true);
  await click(page, '.pane [data-pane-action="right"]');
  await page.until('document.querySelectorAll("#panes .xterm").length === 2', 'split on the focused pane computer');
  assert.deepEqual(await page.eval('controllerShell.events.filter(([, m]) => m.t === "open" && m.new).map(([pc]) => pc)'), ['first']);
  await capture(page, 'split');
  await click(page, '#gear');
  await page.until('document.querySelectorAll("[id^=shell-choice-][id$=-value]").length === 2 && ' +
    'document.querySelector("[id^=shell-choice-][id$=-value]").textContent === "PowerShell"', 'per-computer shell settings');
  await capture(page, 'settings');
  await loadTerminalTool('en', { allHeld: true });
  await page.until(visible('.shell-empty:not([hidden], :disabled)'), 'empty workspace with a New terminal button');
  assert.equal(await page.eval('document.querySelectorAll(".tab").length'), 0);
  await capture(page, 'empty');
  await click(page, '.shell-empty');
  await page.until(visible('.pane .xterm'), 'new terminal from an empty workspace');
  assert.deepEqual(page.errors, []);
});

test('terminal title bars and picker fit both themes in every language', { timeout: 90000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  for (const lang of LANGS) for (const dark of [false, true]) for (const width of [1280, 900]) for (const overlay of [false, true]) {
    const height = width === 1280 ? 800 : 600;
    const mode = overlay ? 'window-controls-overlay' : 'browser';
    await page.metrics(width, height);
    await page.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] });
    const clear = await emulateTitleBar(page, { overlay });
    await loadTerminalTool(lang);
    await clear();
    await insets(page, { right: 232, height: 32 });
    assert.equal(await page.eval('document.querySelector(".tab-title").textContent'), overlay ? 'Workstation #1' : 'Build deskway');
    await page.until(visible('.pane .xterm'), 'terminal ready');
    assert.equal(await page.eval('document.querySelector(".terminal-tool").dataset.tabStyle'), overlay ? 'window' : 'capsule', mode);
    assert.equal(await page.eval('document.documentElement.scrollWidth'), width, mode);
    if (overlay) {
      assert.ok(await page.eval('document.querySelector("#gear").getBoundingClientRect().right <= ' + lit(width - 232)));
      assert.equal(await page.eval('document.querySelector(".hbar").offsetHeight'), 40);
    }
    await capture(page, [mode, lang, dark ? 'dark' : 'light', width].join('-'));
    await click(page, '.shell-computer-picker');
    assert.equal(await page.eval('document.querySelector(".shell-picker-menu input").getAttribute("placeholder")'), WEB_TEXTS[lang]['terminal.filterComputers']);
    assert.equal(await page.eval('document.documentElement.scrollWidth'), width);
    assert.deepEqual(page.errors, []);
  }
});

test('macOS overlay aligns the terminal controls with the titlebar area', { timeout: 30000 }, async (t) => {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(1280, 800);
  for (const dark of [false, true]) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    const clear = await emulateTitleBar(page, { overlay: true, mac: true });
    await loadTerminalTool();
    await clear();
    await insets(page, { x: 82, right: 78, height: 38 });
    await page.until(visible('.pane .xterm'), 'terminal ready');
    assert.deepEqual(await page.eval('[".shell-computer-picker", "#gear"].map(s => {' +
      ' const r = document.querySelector(s).getBoundingClientRect(); return (r.top + r.bottom) / 2; })'), [19, 19]);
    assert.equal(await page.eval('getComputedStyle(document.querySelector(".shell-caption-line")).display'), 'none');
    assert.equal(await page.eval('getComputedStyle(document.querySelector(".shell-brand")).display'), 'none');
    await capture(page, 'mac-overlay-' + (dark ? 'dark' : 'light'));
  }
});

test('the computers page opens one terminal window and shows the icon alone in portrait', { timeout: 30000 }, async (t) => {
  const { page, load } = await launch(t);
  await load();
  await page.metrics(1280, 800);
  await page.eval('fixture.showDevices([]); window.opened = []; const win = { closed: false, focus: () => opened.push("focus") }; ' +
    'window.open = (url) => { opened.push(new URL(url).search); return win; }');
  await capture(page, 'computers-landscape');
  await click(page, '.terminal-tool-entry');
  await click(page, '.terminal-tool-entry');
  assert.deepEqual(await page.eval('opened'), ['?terminals', 'focus']);
  await page.metrics(390, 844, true);
  assert.equal(await page.eval('getComputedStyle(document.querySelector(".terminal-tool-entry > span")).display'), 'none');
  assert.equal(await page.eval('document.documentElement.scrollWidth'), 390);
  await capture(page, 'computers-portrait');
});
