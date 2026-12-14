import { h } from '../core/dom.js';
import { CONTROLLER_MAC, store } from '../core/env.js';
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

export function firstLayout(width, height) {
  return height * 2 > width * 3 ? 'portrait' : 'landscape';
}

export function windowLayout(root, change) {
  const key = 'deskway.layout';
  const saved = store.get(key);
  let layout = saved === 'portrait' || saved === 'landscape' ? saved : firstLayout(innerWidth, innerHeight);
  root.dataset.layout = layout;
  if (layout !== saved) store.set(key, layout);
  function select(next) {
    if (next === layout) return;
    layout = next;
    root.dataset.layout = next;
    store.set(key, next);
    change(next);
  }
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
