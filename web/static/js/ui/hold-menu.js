import { buzz } from '../core/env.js';

// A press that opens a menu does not also activate the row or card. Presses on the ⋯ or in the menu are theirs.
export function holdToOpen(el, menu, { allows = () => true, touchOnly = false } = {}) {
  let timer = null;
  let start = null;
  let held = false;
  const cancel = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };
  // `hold`: opened by a press still down, whose click is to be dropped.
  const mine = (e) => menu.el.isConnected && !menu.el.contains(e.target) && allows(e);
  const open = (hold, e) => {
    cancel();
    if (!mine(e)) return;
    held = hold;
    buzz(15);
    menu.open({ x: e.clientX, y: e.clientY });
  };
  el.addEventListener('pointerdown', (e) => {
    held = false;
    if (e.button !== 0 || (touchOnly && e.pointerType !== 'touch') || !mine(e)) return;
    start = [e.clientX, e.clientY];
    cancel();
    timer = setTimeout(() => open(true, e), 550);
    // Lifting anywhere ends the hold, even if this card was replaced meanwhile.
    const lift = () => { cancel(); document.removeEventListener('pointerup', lift, true); document.removeEventListener('pointercancel', lift, true); };
    document.addEventListener('pointerup', lift, true);
    document.addEventListener('pointercancel', lift, true);
  });
  el.addEventListener('click', (e) => { if (held && mine(e)) { held = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10) cancel(); });
  // A right click, or a touch hold the browser reports as one (its own menu never shows: app-feel.js):
  // the card's menu, unless the hold has opened it already.
  el.addEventListener('contextmenu', (e) => {
    if (!mine(e)) return;
    e.preventDefault();
    if (!held) open(!!timer, e);
  });
}
