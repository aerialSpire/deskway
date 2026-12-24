import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Real key events on page `p`, each with the modifiers of the keys held so far.
const MODS = { ControlLeft: 2, ControlRight: 2, MetaLeft: 4, AltLeft: 1, ShiftLeft: 8 };
const VK = { ControlLeft: 17, ControlRight: 17, MetaLeft: 91, ShiftLeft: 16,
  F10: 121, Enter: 13, Backspace: 8, Home: 36, End: 35, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  AltLeft: 18, Tab: 9, Space: 32, Escape: 27 };
export function keyboardOf(p) {
  const held = new Set();
  const press = async (code, down, { key, windowsVirtualKeyCode = VK[code], text, ...extra } = {}) => {
    if (/^(Key[A-Z]|Digit[0-9])$/.test(code)) windowsVirtualKeyCode ??= code.charCodeAt(code.length - 1);
    if (down) held.add(code); else held.delete(code);
    const modifiers = [...held].reduce((m, c) => m | (MODS[c] || 0), 0);
    key ??= { ControlLeft: 'Control', ControlRight: 'Control', MetaLeft: 'Meta', AltLeft: 'Alt', ShiftLeft: 'Shift',
      Tab: 'Tab', Space: ' ', Escape: 'Escape' }[code] || (/^Key|^Digit/.test(code) ? code.slice(-1).toLowerCase() : code);
    const type = down ? (text ? 'keyDown' : 'rawKeyDown') : 'keyUp';
    const location = MODS[code] ? (code.endsWith('Right') ? 2 : 1) : 0;
    await p.send('Input.dispatchKeyEvent', { type, text: down ? text : undefined, code, key, modifiers,
      windowsVirtualKeyCode, location, ...extra });
  };
  const key = async (code, options = {}) => {
    const text = code === 'Space' ? ' ' : code === 'Enter' ? '\r' : undefined;
    await press(code, true, { text, ...options });
    await press(code, false, options);
  };
  return { press, held, key };
}

// Real pointer input through DevTools, at points [x, y] in the page.
export function pointer(page, type, [x, y], clickCount = 1, button = 'left', pointerType = 'mouse', modifiers = 0) {
  const buttons = type === 'mouseReleased' ? 0 : { left: 1, right: 2, middle: 4, none: 0 }[button];
  return page.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount, pointerType, modifiers });
}

export const wheel = (page, [x, y], deltaY, deltaX = 0) =>
  page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY });

export async function click(page, at, button = 'left', count = 1) {
  for (const type of ['mousePressed', 'mouseReleased']) await pointer(page, type, at, count, button);
}

export async function drag(page, start, ...moves) {
  await pointer(page, 'mousePressed', start);
  for (const at of moves) await pointer(page, 'mouseMoved', at);
  await pointer(page, 'mouseReleased', moves.at(-1));
}

export const heldPress = (finger, during) => async (page, at) => {
  if (finger) await touch(page, 'touchStart', [at]);
  else await pointer(page, 'mousePressed', at);
  try { await during(page); }
  finally {
    if (finger) await touch(page, 'touchEnd', []);
    else await pointer(page, 'mouseReleased', at);
  }
};

// Every finger on the glass after the change, one point each (their ids are their places in the
// list). DevTools cannot lift one finger while others stay: touchEnd lifts them all.
export const touch = (p, type, points, timestamp) => p.send('Input.dispatchTouchEvent', {
  type, timestamp, touchPoints: points.map((point, id) => Array.isArray(point) ? { x: point[0], y: point[1], id } : point),
});

// One finger down at `at`, moved by `step` ([dx, dy]) `steps` times a frame apart, then lifted.
export async function swipe(p, [x, y], [dx, dy], steps) {
  await touch(p, 'touchStart', [[x, y]]);
  for (let i = 1; i <= steps; i++) {
    await touch(p, 'touchMove', [[x + i * dx, y + i * dy]]);
    await p.eval('new Promise(requestAnimationFrame)');
  }
  await touch(p, 'touchEnd', []);
}

// A precise drag ends at rest. Give the input events a gesture timeline so the browser
// does not interpret a fast test machine's last move as the start of a fling.
export async function touchDrag(page, [x, y], [endX, endY]) {
  const send = timedTouch(page, Date.now() / 1000 - .4);
  await send('touchStart', [[x, y]], 0);
  for (let i = 1; i <= 10; i++) {
    await send('touchMove', [[x + (endX - x) * i / 10, y + (endY - y) * i / 10]], i * 20);
  }
  await send('touchEnd', [], 400);
}

// Clicks the element that the expression `find` gives, once it stands still and nothing covers it.
export async function clickSteady(page, find, press = click) {
  const at = await page.eval(`(async () => {
    let last;
    for (const end = performance.now() + 10_000; performance.now() < end;) {
      // Both measures are taken in a frame: size observers arrange the page between two of them.
      await new Promise(requestAnimationFrame);
      const el = ${find};
      const { x, y, width, height } = el?.getBoundingClientRect() ?? {};
      const at = [x + width / 2, y + height / 2];
      if (width && String(at) === last && el.contains(document.elementFromPoint(...at))) return at;
      last = String(at);
    }
  })()`);
  assert.ok(at, `nothing to click at ${find}`);
  await press(page, at);
}

// Polls `read` until it gives something truthy, and returns that.
export async function waitFor(read, label, ms = 30000) {
  const end = Date.now() + ms;
  do {
    const value = await read();
    if (value) return value;
    await delay(100);
  } while (Date.now() < end);
  if (typeof label === 'function') label = await label();
  throw new Error(`timed out waiting for ${label}`);
}

export const centre = (p, selector) => p.eval((target) => {
  const r = document.querySelector(target).getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}, selector);

// The mouse moved, no button down, to a point [x, y] or the middle of the element matching a
// selector. Returns the point.
export async function hover(p, at) {
  const [x, y] = typeof at === 'string' ? await centre(p, at) : at;
  await pointer(p, 'mouseMoved', [x, y], 0, 'none');
  return [x, y];
}

// Let fonts, resize observers and finite transitions finish before measuring.
export const settle = page => page.eval(`(async () => {
  await document.fonts.ready;
  const frame = () => new Promise(requestAnimationFrame);
  await frame();
  await Promise.allSettled(document.getAnimations().filter(a =>
    a.playState === 'running' && Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished));
  await frame();
  await frame();
})()`);

// Resolves once the animations and transitions of the element matching `selector` have finished.
export const settled = (p, selector) => p.eval(`(() => {
  const node = document.querySelector(${JSON.stringify(selector)});
  node.getBoundingClientRect();
  return Promise.allSettled(node.getAnimations().map(({ finished }) => finished)).then(() => true);
})()`);

// Optional server update while the finger is down. A held gesture ends
// on the observed response (menu, repeat, etc.), never a guessed duration.
export async function tap(page, at, { during, until } = {}) {
  await heldPress(true, async () => {
    if (during) await page.v(during);
    if (until) await until();
  })(page, at);
}

export const pressSelector = (page, selector, input = click, options) =>
  clickSteady(page, 'document.querySelector(' + JSON.stringify(selector) + ')', (p, at) => input(p, at, options));

export const controlsOf = (page, phone = false, prefix = '') =>
  (selector, options) => pressSelector(page, prefix + selector, phone ? tap : click, options);

export function timedTouch(page, start = Date.now() / 1000) {
  return async (type, points, ms) => {
    await touch(page, type, points, start + ms / 1000);
    if (type === 'touchMove') await page.eval('new Promise(requestAnimationFrame)');
  };
}

export function dragBy(page, [x, y], [dx, dy]) {
  return drag(page, [x, y], ...[1, 2, 3].map(step => [x + dx * step / 3, y + dy * step / 3]));
}

export async function pickLang(page, lang, press = controlsOf(page)) {
  if (await page.eval("document.querySelector('.app-bar-language').getClientRects().length")) {
    await press('.app-bar-language');
  } else {
    await press('.app-bar-account');
    await press('.menu:popover-open [aria-haspopup=menu]');
  }
  await press(`.menu:popover-open [lang="${lang}"]`);
  await page.until(`document.documentElement.lang === ${JSON.stringify(lang)}`, lang);
  // A menu keeps its words, in the language before, while it fades.
  await page.until("![...document.querySelectorAll('.menu')].some(menu => menu.getClientRects().length)", 'the language menu gone');
}
