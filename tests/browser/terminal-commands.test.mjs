import assert from 'node:assert/strict';
import { test } from 'node:test';
import { touchDrag } from '../browser-input.mjs';
import { centre } from '../e2e/harness.mjs';
import { capture, controlsOf, launch, visible, settle } from './harness.mjs';

const menu = '.command-menu:popover-open';
const saved = menu + ' .menu-choice:not(.command-add)';
const add = menu + ' .command-add';
const form = '#dialog-root form';

async function terminal(t, title = 'Build') {
  const { page, loadTerminalTool } = await launch(t);
  await page.metrics(390, 844, true, 1);
  await loadTerminalTool('en', { portrait: true });
  assert.ok(await page.clickText('.terminal-portrait-row .list-row', title));
  await page.until('document.querySelector(".keypad")?.inert === false', 'terminal ready');
  const press = controlsOf(page, true);
  const list = () => page.eval("[...document.querySelectorAll('" + saved + " .menu-item-label')].map(el => el.textContent)");
  return { page, press, list };
}

test('cmd saves the last submitted line once and isolates arbitrary program IDs', async t => {
  const { page, press, list } = await terminal(t);
  await page.eval("controllerShell.theme('light')");
  await press('.kb-bar [aria-label="Compose"]');
  await page.send('Input.insertText', { text: '/status' });
  await press('.compose-actions .primary');
  await page.until('controllerShell.keys.includes("/status")', 'sent text');
  await press('.compose-close');
  await press('.command-manage');
  assert.equal(await page.eval("document.querySelector('" + add + "').textContent"), '/status');
  assert.deepEqual(await list(), []);
  await settle(page);
  await capture(page, 'command-candidate');
  await press(add + ' button.btn');
  assert.deepEqual(await list(), ['/status']);
  await press('.command-manage');
  await press('.command-manage');
  assert.equal(await page.eval("document.querySelector('" + menu + " .command-current').textContent"), '/status');
  assert.equal(await page.eval("document.querySelector('" + add + "').textContent"), 'Add command');
  await press('.command-manage');
  await page.eval("controllerShell.list('first', { rows: [{ id: 1, program: 'new-plugin' }] })");
  await settle(page);
  await press('.command-manage');
  assert.deepEqual(await list(), []);
  assert.equal(await page.eval("document.querySelector('" + add + "').textContent"), 'Add command');
  assert.deepEqual(page.errors, []);
});

test('cmd supports manual entry, drag order, editing, execution and removal', async t => {
  const { page, press, list } = await terminal(t);
  await press('.keypad .kb-expand');
  await page.until(visible('.keypad .kb-hide'), 'keyboard expanded');
  await press('.command-manage');
  const save = async text => {
    await page.until(visible(form + ' input'), 'command field');
    assert.equal(await page.eval("document.querySelector('.keypad').classList.contains('collapsed')"), true);
    await page.eval("document.querySelector('" + form + " input').select()");
    await page.send('Input.insertText', { text });
    await press(form + ' [type=submit]');
    await page.until(visible(menu), 'saved commands');
  };
  for (const text of ['/one', '/two']) {
    await press(add + ' .menu-item');
    await save(text);
  }
  assert.deepEqual(await list(), ['/two', '/one']);
  await touchDrag(page, await centre(page, saved + ' .command-grip'), await centre(page, saved + ':last-child .command-grip'));
  assert.deepEqual(await list(), ['/one', '/two']);
  await press('.command-manage');
  await press('.keypad .kb-expand');
  await press('.command-manage');
  await press(saved + ' .menu-item');
  await save('/edited');
  assert.deepEqual(await list(), ['/edited', '/two']);
  await settle(page);
  await capture(page, 'command-management');
  await press('.command-send');
  await press(menu + ' .menu-item');
  assert.deepEqual(await page.eval('controllerShell.keys'), ['/edited', '\r']);
  await press('.command-manage');
  await press(saved + ' .menu-item');
  await press(form + ' .danger');
  assert.deepEqual(await list(), ['/two']);
  assert.deepEqual(page.errors, []);
});

test('cmd only suggests echoed keyboard input and refuses to append to an unfinished line', async t => {
  const { page, press } = await terminal(t);
  await press('.kb-expand');
  const letter = '.keypad [data-code=KeyA]';
  const enter = '.keypad .kb-row [data-code=Enter]';
  await press(letter);
  await page.eval("controllerShell.output('first', 'a')");
  await settle(page);
  await press(enter);
  await press('.command-manage');
  const candidate = () => page.eval("document.querySelector('" + add + "').textContent");
  assert.equal(await candidate(), 'a');
  await press(add + ' button.btn');
  await press('.command-manage');
  await press(letter);
  const before = await page.eval('controllerShell.keys.slice()');
  await press('.command-send');
  await press(menu + ' .menu-item');
  assert.deepEqual(await page.eval('controllerShell.keys'), before);
  await press(enter);
  await press('.command-manage');
  assert.equal(await candidate(), 'Add command');
  assert.equal(await page.eval("!!document.querySelector('" + menu + " .command-current')"), false);
  assert.deepEqual(page.errors, []);
});

test('cmd reads a marked shell line and restores only explicitly saved commands after reload', async t => {
  const { page, press, list } = await terminal(t);
  await page.eval("controllerShell.output('first', '\\r\\n\\x1b]133;A\\x07$ \\x1b]133;B\\x07git status')");
  await settle(page);
  await press('.kb-expand');
  await press('.keypad .kb-row [data-code=Enter]');
  await press('.command-manage');
  assert.equal(await page.eval("document.querySelector('" + add + "').textContent"), 'git status');
  await press(add + ' button.btn');
  const origin = await page.eval('performance.timeOrigin');
  await page.send('Page.reload');
  await page.until('performance.timeOrigin !== ' + origin + ' && ' + visible('.terminal-portrait-row'), 'terminal home');
  assert.ok(await page.clickText('.terminal-portrait-row .list-row', 'Build'));
  await page.until('document.querySelector(".keypad")?.inert === false', 'terminal ready');
  await press('.command-manage');
  assert.deepEqual(await list(), ['git status']);
  assert.equal(await page.eval("!!document.querySelector('" + menu + " .command-current')"), false);
  assert.deepEqual(page.errors, []);
});

test('terminal replies do not block a saved command in a Bash session', async t => {
  const { page, press } = await terminal(t, 'Check logs');
  await press('.command-manage');
  await press(add + ' .menu-item');
  await page.send('Input.insertText', { text: 'pwd' });
  await press(form + ' [type=submit]');
  await page.eval("controllerShell.output('second', '\\x1b[6n')");
  await page.until("controllerShell.keys.some(key => key.endsWith('R'))", 'cursor position reply');
  await press('.command-send');
  await press(menu + ' .menu-item');
  assert.deepEqual(await page.eval('controllerShell.keys.slice(-2)'), ['pwd', '\r']);
  assert.deepEqual(page.errors, []);
});

test('a slash command survives terminal redraws before and after Enter', async t => {
  const { page, press } = await terminal(t, 'Run tests');
  await press('.kb-expand');
  for (const code of ['Slash', 'KeyS', 'KeyT', 'KeyA', 'KeyT', 'KeyU', 'KeyS']) {
    await press('.keypad [data-code=' + code + ']');
  }
  assert.equal(await page.eval("controllerShell.keys.join('')"), '/status');
  await page.eval("controllerShell.output('first', '\\x1b[2J\\x1b[H\\x1b[6n')");
  await settle(page);
  const candidate = () => page.eval("document.querySelector('" + add + "').textContent");
  await press('.command-manage');
  assert.equal(await candidate(), '/status');
  await press('.command-manage');
  await press('.keypad .kb-row [data-code=Enter]');
  await press('.command-manage');
  assert.equal(await candidate(), '/status');
  await press(add + ' button.btn');
  await page.eval("controllerShell.output('first', '\\x1b[6n')");
  await press('.command-send');
  await press(menu + ' .menu-item');
  assert.deepEqual(await page.eval('controllerShell.keys.slice(-2)'), ['/status', '\r']);
  assert.deepEqual(page.errors, []);
});

test('command panels share the composer surface and two lines fit in the field in light mode', async t => {
  const { page, press } = await terminal(t);
  await page.eval("controllerShell.theme('light')");
  await press('.kb-bar [aria-label="Compose"]');
  await page.send('Input.insertText', { text: 'first\nsecond' });
  const background = selector => page.eval("getComputedStyle(document.querySelector('" + selector + "')).backgroundColor");
  const surface = await background('.compose-box');
  assert.equal(surface, await background('.keypad'));
  assert.ok(await page.eval(`(() => {
    const input = document.querySelector('.compose-box textarea');
    const style = getComputedStyle(input);
    return input.value.includes('\\n') && input.clientHeight === input.scrollHeight
      && input.clientHeight > 2 * parseFloat(style.lineHeight) && parseFloat(style.fontSize) <= 14;
  })()`));
  await press('.command-manage');
  assert.equal(await background(menu), surface);
  await press(add + ' .menu-item');
  assert.equal(await background(form), surface);
  assert.equal(await background(form + ' input'), await background('.compose-box textarea'));
  assert.deepEqual(page.errors, []);
});
