// Real key events on page `p`, each with the modifiers of the keys held so far.
const MODS = { ControlLeft: 2, ControlRight: 2, MetaLeft: 4, AltLeft: 1, ShiftLeft: 8 };
const VK = { ControlLeft: 17, ControlRight: 17, MetaLeft: 91, ShiftLeft: 16,
  KeyA: 65, KeyC: 67, KeyF: 70, KeyV: 86, AltLeft: 18, Tab: 9, Space: 32, Escape: 27 };
export function keyboardOf(p) {
  const held = new Set();
  const press = async (code, down, { key, windowsVirtualKeyCode = VK[code] } = {}) => {
    if (down) held.add(code); else held.delete(code);
    const modifiers = [...held].reduce((m, c) => m | (MODS[c] || 0), 0);
    key ??= { ControlLeft: 'Control', ControlRight: 'Control', MetaLeft: 'Meta', AltLeft: 'Alt', ShiftLeft: 'Shift',
      Tab: 'Tab', Space: ' ', Escape: 'Escape' }[code] || code.slice(-1).toLowerCase();
    await p.send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', code, key, modifiers, windowsVirtualKeyCode, location: code.endsWith('Right') ? 2 : code.endsWith('Left') ? 1 : 0 });
  };
  return { press, held };
}

// Real pointer input through DevTools, at points [x, y] in the page.
export async function click(p, [x, y], button = 'left', clickCount = 1) {
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount });
}

// Every finger on the glass after the change, one point each (their ids are their places in the
// list). DevTools cannot lift one finger while others stay: touchEnd lifts them all.
export const touch = (p, type, points) => p.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });

// One finger down at `at`, moved by `step` ([dx, dy]) `steps` times a frame apart, then lifted.
export async function swipe(p, [x, y], [dx, dy], steps) {
  await touch(p, 'touchStart', [[x, y]]);
  for (let i = 1; i <= steps; i++) {
    await touch(p, 'touchMove', [[x + i * dx, y + i * dy]]);
    await p.eval('new Promise(requestAnimationFrame)');
  }
  await touch(p, 'touchEnd', []);
}
