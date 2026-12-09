import { h, svg } from './js/dom.js';

const shapes = {
  plus: '<path d="M1 6h10M6 1v10"/>',
  close: '<path d="M1 1l10 10M11 1L1 11"/>',
  minimize: '<path d="M1 6h10"/>',
  maximize: '<rect x="1.5" y="1.5" width="9" height="9" rx="1"/>',
  restore: '<rect x="1.5" y="3.5" width="7" height="7" rx="1"/><path d="M3.5 3.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1"/>',
  splitRight: '<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M6 1.5v9"/>',
  splitDown: '<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M1.5 6h9"/>',
  zoomPane: '<path d="M7 1.5h3.5V5M10.5 1.5 7 5M5 10.5H1.5V7M1.5 10.5 5 7"/>',
  restorePane: '<path d="M9.8 2.2 6.6 5.4M6.6 2.2v3.2h3.2M2.2 9.8l3.2-3.2M2.2 6.6h3.2v3.2"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="2" cy="6" r=".85"/><circle cx="6" cy="6" r=".85"/><circle cx="10" cy="6" r=".85"/></g>',
  grip: '<path d="M4 2.5v7m4-7v7" stroke-linecap="round"/>',
  sidebar: '<rect x="1.5" y="2" width="9" height="8" rx="1"/><path d="M5.1 2v8"/><path class="sidebar-arrow" d="m7.2 4.5 1.5 1.5-1.5 1.5"/>',
  sidebarMode: '<path d="M4.7 3h5.1M4.7 6h5.1M4.7 9h5.1"/><g fill="currentColor" stroke="none"><circle cx="2" cy="3" r=".65"/><circle cx="2" cy="6" r=".65"/><circle cx="2" cy="9" r=".65"/></g>',
  compactRows: '<path d="M2.4 3h7.2M2.4 6h7.2M2.4 9h7.2"/>',
  newTerminal: '<path d="M10.8 5V3a1 1 0 0 0-1-1H2.2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1H6M3.2 4.1l1.5 1.4-1.5 1.4M8.9 6.6v4M6.9 8.6h4"/>',
  newGroup: '<path d="M10.6 5.4V4.2a.9.9 0 0 0-.9-.9H5.5L4.4 2.2H2.3a.9.9 0 0 0-.9.9v5.5a.9.9 0 0 0 .9.9h3.6M8.8 6.6v4m-2-2h4"/>',
};

export const chromeIcon = (name) => svg(`<svg class="chrome-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">${shapes[name]}</svg>`);

export function windowButton(id, icon, labelKey, run) {
  return h('button', { id, type: 'button', class: 'btn icon compact', 'data-i18n-attr': `aria-label=${labelKey}`,
    onclick: run }, chromeIcon(icon));
}
