// Real pointer input through DevTools, at points [x, y] in the page.
export async function click(p, [x, y], button = 'left') {
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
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
