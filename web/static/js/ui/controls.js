import { h, svg } from '../dom.js';

export function iconButton(icon, { size = 'page', class: extra = '', ...attrs } = {}) {
  const style = size === 'compact' ? 'btn text icon inline icon-button-compact' : size === 'control' ? 'btn text icon' : 'btn more';
  return h('button', { class: extra ? `${style} ${extra}` : style, type: 'button', ...attrs },
    typeof icon === 'string' ? svg(icon) : icon);
}

export const copyableCode = (text) => h('code', { class: 'copyable-code' }, text);

const thinIcon = (shape) => `<svg class="chrome-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">${shape}</svg>`;

export const ICONS = {
  // The Shell uses these small glyphs beside terminal text.
  plusThin: thinIcon('<path d="M1 6h10M6 1v10"/>'),
  closeThin: thinIcon('<path d="M1 1l10 10M11 1L1 11"/>'),
  splitRight: thinIcon('<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M6 1.5v9"/>'),
  splitDown: thinIcon('<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M1.5 6h9"/>'),
  zoomPane: thinIcon('<path d="M7 1.5h3.5V5M10.5 1.5 7 5M5 10.5H1.5V7M1.5 10.5 5 7"/>'),
  restorePane: thinIcon('<path d="M9.8 2.2 6.6 5.4M6.6 2.2v3.2h3.2M2.2 9.8l3.2-3.2M2.2 6.6h3.2v3.2"/>'),
  // One drawing for every ⋯ menu. Its size follows the text beside it (design.css).
  more: thinIcon('<g class="more-dots" fill="currentColor" stroke="none"><circle cx="2" cy="6" r=".85"/><circle cx="6" cy="6" r=".85"/><circle cx="10" cy="6" r=".85"/></g>'),
  grip: thinIcon('<path d="M4 2.5v7m4-7v7" stroke-linecap="round"/>'),
  sidebar: thinIcon('<rect x="1.5" y="2" width="9" height="8" rx="1"/><path d="M5.1 2v8"/><path class="sidebar-arrow" d="m7.2 4.5 1.5 1.5-1.5 1.5"/>'),
  sidebarMode: thinIcon('<path d="M4.7 3h5.1M4.7 6h5.1M4.7 9h5.1"/><g fill="currentColor" stroke="none"><circle cx="2" cy="3" r=".65"/><circle cx="2" cy="6" r=".65"/><circle cx="2" cy="9" r=".65"/></g>'),
  compactRows: thinIcon('<path d="M2.4 3h7.2M2.4 6h7.2M2.4 9h7.2"/>'),
  settings: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.25"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/></svg>',
  search: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="4.5"/><path d="m12 12 4 4"/></svg>',
  filter: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M4 6h12M6 10h8M8 14h4"/></svg>',
  activity: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Z"/><circle cx="10" cy="10" r="2.25"/></svg>',
  terminal: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="14" height="12" rx="1.6"/><path d="m5 7 2.4 2.1L5 11.2m4.4.2H13"/></svg>',
  newTerminal: thinIcon('<path d="M10.8 5V3a1 1 0 0 0-1-1H2.2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1H6M3.2 4.1l1.5 1.4-1.5 1.4M8.9 6.6v4M6.9 8.6h4"/>'),
  newGroup: thinIcon('<path d="M10.6 5.4V4.2a.9.9 0 0 0-.9-.9H5.5L4.4 2.2H2.3a.9.9 0 0 0-.9.9v5.5a.9.9 0 0 0 .9.9h3.6M8.8 6.6v4m-2-2h4"/>'),
  // The way back, drawn in the title's own type: sized by the title (style.css .title-back).
  titleBack: '<svg viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 1.5 2 10l8 8.5"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2.5 7.2l3 3 6-6.4"/></svg>',
  globe: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c1.7 1.8 2.6 3.9 2.6 6.2S9.7 12.4 8 14.2C6.3 12.4 5.4 10.3 5.4 8S6.3 3.6 8 1.8z"/></svg>',
  appearanceSystem: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><rect x="1.6" y="2.6" width="12.8" height="8.2" rx="1.3"/><path d="M8 10.8v2.7M5.1 13.5h5.8"/></svg>',
  sun: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.7"/><path d="M8 1.5v1.4m0 10.2v1.4M1.5 8h1.4m10.2 0h1.4M3.4 3.4l1 1m7.2 7.2 1 1m0-9.2-1 1m-7.2 7.2-1 1"/></svg>',
  moon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M13.7 9.3A5.8 5.8 0 0 1 6.7 2.3a5.9 5.9 0 1 0 7 7Z"/></svg>',
  qr: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="2" width="4.5" height="4.5"/><rect x="9.5" y="2" width="4.5" height="4.5"/><rect x="2" y="9.5" width="4.5" height="4.5"/><path d="M9.5 9.5h2v2M14 9.5v1.5M9.5 14h1.5M12.5 12.5H14V14"/></svg>',
  chevron: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5"/></svg>',
  layoutLandscape: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10" rx="1.5"/><path d="M6 3v10"/></svg>',
  layoutPortrait: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><rect x="3" y="1.5" width="10" height="13" rx="1.5"/><path d="M3 10h10"/></svg>',
  close: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5L9.5 9.5 M9.5 2.5L2.5 9.5"/></svg>',
  phone: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="6" y="2.5" width="8" height="15" rx="1.6"/><path d="M9 15h2"/></svg>',
  laptop: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="4" y="4.5" width="12" height="8" rx="1"/><path d="M2.5 15.5h15"/></svg>',
  person: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="10" cy="7" r="3.2"/><path d="M3.5 17c.8-3.3 3.3-5 6.5-5s5.7 1.7 6.5 5"/></svg>',
  plus: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>',
  server: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="5.5" rx="1"/><rect x="2.5" y="11" width="15" height="5.5" rx="1"/><path d="M5.5 6.25h.01M5.5 13.75h.01"/></svg>',
  screen: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="10" rx="1"/><path d="M10 13.5v3M7 16.5h6"/></svg>',
  // A row that opens a page.
  forward: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  // The same phone and lens as the app tiles in host/src/icon.rs.
  mark: '<svg viewBox="86 86 340 340" aria-hidden="true"><rect x="96" y="106" width="170" height="300" rx="32" fill="#3F7FFA"/><circle cx="266" cy="256" r="150" fill="#93BCFF"/><rect x="96" y="106" width="170" height="300" rx="32" fill="#1C48C8" style="clip-path: circle(150px at 170px 150px) fill-box"/></svg>',
  // Entries of a folder, by kind.
  folder: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.5a1 1 0 0 1 1-1h4l1.6 1.8h7.4a1 1 0 0 1 1 1v8.2a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/></svg>',
  file: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M5 2.5h6.5l3.5 3.5v11.5H5z"/><path d="M11.5 2.5V6H15"/></svg>',
  link: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M8.5 11.5l3-3"/><path d="M9.5 6.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7l-1.2 1.2"/><path d="M10.5 13.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7l1.2-1.2"/></svg>',
  // The input box and pictures, beside the on-screen keyboard.
  compose: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2.5"/><path d="M6 7.5h8M6 11h3.5M13 10v4M11.8 10h2.4M11.8 14h2.4"/></svg>',
  picture: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2.5"/><circle cx="7" cy="7.6" r="1.4"/><path d="m3 14.6 4-3.8 3 2.7 2.6-2.4 4.4 3.9"/></svg>',
  // Hide keyboard: a keyboard with an arrow pointing down.
  hideKeyboard: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="19" height="11.5" rx="2"/><path d="M6 6.8h.01M9.3 6.8h.01M12.6 6.8h.01M15.9 6.8h.01M18 6.8h.01M6 10.6h.01M18 10.6h.01M9 10.6h6"/><path d="M8.5 18l3.5 3 3.5-3"/></svg>',
};

export const computerIcon = (computer) => ICONS[computer ? { macos: 'laptop', linux: 'server' }[computer.os] ?? 'screen' : 'sidebarMode'];

export const spinner = () => h('span', { class: 'spinner', 'aria-hidden': 'true' });

export const loading = (text, cls = '') => h('div', { class: `loading ${cls}`, role: 'status' }, spinner(), text);

export const emptyState = (text, { title } = {}) => h('div', { class: 'empty' },
  title ? h('h2', {}, title) : null,
  h('p', {}, text));

// A row of a .list (design.css): its icon, its name, the line under it and its end. With
// `onclick` the whole row is a button, with a forward icon when no end is supplied. Use null for no icon.
// `name` is a string (one line, … when long) or a node; `sub` and `end` are text, nodes or lists.
export function listRow({ icon, name, sub, end, onclick, link = false, dense = false, className = '', attrs = {} }) {
  const button = !!onclick;
  return h(button ? 'button' : 'div', { class: `list-row${dense ? ' dense' : ''}${className ? ` ${className}` : ''}`, ...(button ? { type: 'button', onclick } : {}), ...attrs },
    icon ? h('span', { class: 'list-icon' }, typeof icon === 'string' ? svg(icon) : icon) : null,
    h('span', { class: 'list-text' },
      h('span', { class: `list-name${link ? ' link' : ''}` }, typeof name === 'string' ? h('span', { class: 'name', title: name }, name) : name),
      sub === undefined || sub === null ? null : h('span', { class: 'list-sub' }, sub)),
    end !== null && (end || button) ? h('span', { class: 'list-end' }, end || svg(ICONS.forward)) : null);
}

// One setting: what it is, a line under it (text or an element), and its control at the end.
export const settingRow = (label, sub, control) => h('div', { class: 'setting-row' },
  h('div', {}, h('div', {}, label), sub === null || sub === undefined ? null : h('div', { class: 'sub' }, sub)),
  control);

export const notice = (children, { tag = 'div', ...attrs } = {}) =>
  h(tag, { class: 'notice', role: 'status', ...attrs }, children);
