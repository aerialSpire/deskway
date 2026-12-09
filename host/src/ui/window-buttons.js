import { h, svg } from './js/dom.js';

const shapes = {
  plus: '<path d="M1 6h10M6 1v10"/>',
  close: '<path d="M1 1l10 10M11 1L1 11"/>',
  minimize: '<path d="M1 6h10"/>',
  maximize: '<rect x="1.5" y="1.5" width="9" height="9" rx="1"/>',
  restore: '<rect x="1.5" y="3.5" width="7" height="7" rx="1"/><path d="M3.5 3.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1"/>',
};

export const windowIcon = (name) => svg(`<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">${shapes[name]}</svg>`);

export function windowButton(id, icon, labelKey, run) {
  return h('button', { id, type: 'button', class: 'btn icon compact', 'data-i18n-attr': `aria-label=${labelKey}`,
    onclick: run }, windowIcon(icon));
}
