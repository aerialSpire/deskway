import { h } from '../core/dom.js';
import { CONTROLLER_MAC, orientation, tabStore } from '../core/env.js';
import { t } from '../core/i18n.js';
import { ICONS } from './controls.js';

export function captionLine() {
  return h('span', { class: 'shell-caption-line', 'aria-hidden': 'true' },
    h('span', { class: 'glow' }), h('span', { class: 'line' }));
}

export function followCaptionFocus(root, signal) {
  root.toggleAttribute('data-mac', CONTROLLER_MAC);
  const sync = () => root.toggleAttribute('data-window-focused', document.hasFocus());
  sync();
  window.addEventListener('focus', sync, { signal });
  window.addEventListener('blur', sync, { signal });
}

const windowLayouts = new Map();

// Session storage can be copied from an opener. A fresh navigation chooses its own shape.
export function windowLayout(root, key, { returning, change }) {
  const saved = windowLayouts.get(key) ?? (returning && tabStore.get(key));
  let layout;
  function select(next) {
    if (next === layout) return;
    const previous = layout;
    layout = next;
    root.dataset.layout = next;
    windowLayouts.set(key, next);
    tabStore.set(key, next);
    if (previous) change(next);
  }
  select(saved === 'portrait' || saved === 'landscape' ? saved : orientation());
  return {
    get: () => layout,
    select,
    flip: () => select(layout === 'portrait' ? 'landscape' : 'portrait'),
  };
}

// What switching the layout looks like from `layout`: the way to the other one.
export function layoutFace(layout) {
  const portrait = layout === 'landscape';
  return { label: t(portrait ? 'terminal.layout.switch.portrait' : 'terminal.layout.switch.landscape'),
    icon: portrait ? ICONS.layoutPortrait : ICONS.layoutLandscape };
}

export const fold = (el, folded) => el?.toggleAttribute('data-no-room', folded);

// The row includes its own minimum drag space and is constrained by the available caption area.
// Measure real controls in order, with the same fonts and state the person sees.
export function fitRow(row, steps) {
  function fits() {
    const { left, right } = row.getBoundingClientRect();
    function inside(child) {
      if (getComputedStyle(child).display === 'contents') return [...child.children].every(inside);
      if (!child.getClientRects().length) return true;
      const box = child.getBoundingClientRect();
      return box.left >= left - 0.5 && box.right <= right + 0.5;
    }
    return [...row.children].every(inside);
  }
  for (const step of steps) step(false);
  for (const step of steps) {
    if (fits()) break;
    step(true);
  }
}
