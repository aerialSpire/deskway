import { dropdown } from './menu.js';
import { buzz } from '../core/env.js';

// A press that opens a menu does not also activate the row or card. Presses on the ⋯ or in the menu are theirs.
export function holdToOpen(el, menu, { allows = () => true, touchOnly = false, keyboard = false, beforeOpen } = {}) {
  let timer = null;
  let start = null;
  let held = false;
  const cancel = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };
  // `hold`: opened by a press still down, whose click is to be dropped.
  const mine = (e) => el.isConnected && !menu.el?.contains(e.target) && allows(e);
  const open = (hold, e) => {
    cancel();
    if (!mine(e)) return;
    held = hold;
    beforeOpen?.(e);
    if (hold) buzz(15);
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
  if (keyboard) el.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) || !mine(e)) return;
    e.preventDefault();
    e.stopPropagation();
    beforeOpen?.(e);
    const rect = e.target.getBoundingClientRect();
    menu.open({ x: rect.left, y: rect.bottom });
    menu.el?.querySelector('.menu-item:enabled')?.focus({ preventScroll: true });
  });
  el.addEventListener('contextmenu', (e) => {
    if (!mine(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!held) open(!!timer, e);
  });
}

// A point-only menu is mounted only for the duration of the interaction. The surface
// can be a grid row or a tab whose children must stay in the same order.
export function contextActions(surface, items, allows = () => true) {
  let current;
  const point = {
    get el() { return current?.el; },
    open(at) {
      current?.close();
      const trigger = document.activeElement;
      const menu = dropdown(Symbol(), null, items, {
        compact: true, keyboard: true, onClose() {
          menu.el.remove();
          current = null;
          if (trigger?.isConnected && document.activeElement === document.body) trigger.focus({ preventScroll: true });
        },
      });
      current = menu;
      if (surface.matches('button')) surface.after(menu.el);
      else surface.append(menu.el);
      menu.open(at);
      if (menu.el.hidden) { menu.el.remove(); current = null; }
    },
  };
  holdToOpen(surface, point, {
    touchOnly: true, keyboard: true,
    allows: event => !event.target.closest('.menu, input, textarea, [contenteditable]') && allows(event),
  });
  return surface;
}
