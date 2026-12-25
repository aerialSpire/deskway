import { h, svg } from '../core/dom.js';
import { deviceGlyph } from '../models/device-kind.js';

export function iconButton(icon, { size = 'page', class: extra = '', ...attrs } = {}) {
  const style = size === 'heading' ? 'btn icon plain heading-action'
    : size === 'compact' ? 'btn text icon inline icon-button-compact' : size === 'control' ? 'btn text icon' : 'btn more';
  return h('button', { class: extra ? `${style} ${extra}` : style, type: 'button', ...attrs },
    typeof icon === 'string' ? svg(icon) : icon);
}

const mark = new URL('../../icons/icon-192.png', import.meta.url);
export const appMark = (attrs) => h('img', { src: mark, alt: '', draggable: 'false', ...attrs });

export const copyableCode = (text) => h('code', { class: 'copyable-code' }, text);

const thinIcon = (shape) => `<svg class="chrome-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">${shape}</svg>`;

const keyboardIcon = shape => `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2.5"/>${shape}</svg>`;

const bell = path => `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.2 16.5a2 2 0 0 0 3.6 0M10 2v1${path}"/></svg>`;

export const ICONS = {
  bell: bell('M10 3a5 5 0 0 0-5 5c0 3-1 4-2 6h14c-1-2-2-3-2-6a5 5 0 0 0-5-5Z'),
  bellOff: bell('M2 2l16 16M5.3 6.1Q5 7 5 8c0 3-1 4-2 6h11M8 3.4A5 5 0 0 1 15 8q0 2 .9 3.8'),
  filter: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h14l-5.5 6.5V15l-3 1.5v-6z"/></svg>',
  // The Shell uses these small glyphs beside terminal text.
  plusThin: thinIcon('<path d="M1 6h10M6 1v10"/>'),
  closeThin: thinIcon('<path d="M1 1l10 10M11 1L1 11"/>'),
  splitRight: thinIcon('<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M6 1.5v9"/>'),
  splitDown: thinIcon('<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M1.5 6h9"/>'),
  zoomPane: thinIcon('<path d="M7 1.5h3.5V5M10.5 1.5 7 5M5 10.5H1.5V7M1.5 10.5 5 7"/>'),
  restorePane: thinIcon('<path d="M9.8 2.2 6.6 5.4M6.6 2.2v3.2h3.2M2.2 9.8l3.2-3.2M2.2 6.6h3.2v3.2"/>'),
  // One drawing for every ⋯ menu. Its size follows the text beside it (styles/components/menu.css).
  more: thinIcon('<g class="more-dots" fill="currentColor" stroke="none"><circle cx="2" cy="6" r=".85"/><circle cx="6" cy="6" r=".85"/><circle cx="10" cy="6" r=".85"/></g>'),
  grip: thinIcon('<path d="M4 2.5v7m4-7v7" stroke-linecap="round"/>'),
  sidebar: thinIcon('<rect x="1.5" y="2" width="9" height="8" rx="1"/><path d="M5.1 2v8"/><path class="sidebar-arrow" d="m7.2 4.5 1.5 1.5-1.5 1.5"/>'),
  sidebarMode: thinIcon('<path d="M4.7 3h5.1M4.7 6h5.1M4.7 9h5.1"/><g fill="currentColor" stroke="none"><circle cx="2" cy="3" r=".65"/><circle cx="2" cy="6" r=".65"/><circle cx="2" cy="9" r=".65"/></g>'),
  compactRows: thinIcon('<path d="M2.4 3h7.2M2.4 6h7.2M2.4 9h7.2"/>'),
  // A cog with its teeth: never a sun (the appearance's mark).
  settings: '<svg width="20" height="20" viewBox="-0.35 -0.35 16.7 16.7" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M6.64 3.19 L6.87 1.50 L9.13 1.50 L9.36 3.19 L10.44 3.63 L11.80 2.60 L13.40 4.20 L12.37 5.56 L12.81 6.64 L14.50 6.87 L14.50 9.13 L12.81 9.36 L12.37 10.44 L13.40 11.80 L11.80 13.40 L10.44 12.37 L9.36 12.81 L9.13 14.50 L6.87 14.50 L6.64 12.81 L5.56 12.37 L4.20 13.40 L2.60 11.80 L3.63 10.44 L3.19 9.36 L1.50 9.13 L1.50 6.87 L3.19 6.64 L3.63 5.56 L2.60 4.20 L4.20 2.60 L5.56 3.63Z"/><circle cx="8" cy="8" r="2.1"/></svg>',
  search: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="4.5"/><path d="m12 12 4 4"/></svg>',
  terminal: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="14" height="12" rx="1.6"/><path d="m5 7 2.4 2.1L5 11.2m4.4.2H13"/></svg>',
  newTerminal: thinIcon('<path d="M10.8 5V3a1 1 0 0 0-1-1H2.2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1H6M3.2 4.1l1.5 1.4-1.5 1.4M8.9 6.6v4M6.9 8.6h4"/>'),
  newGroup: thinIcon('<path d="M10.6 5.4V4.2a.9.9 0 0 0-.9-.9H5.5L4.4 2.2H2.3a.9.9 0 0 0-.9.9v5.5a.9.9 0 0 0 .9.9h3.6M8.8 6.6v4m-2-2h4"/>'),
  // The way back, drawn in the title's own type: sized by the title (styles/components/title-area.css .title-back).
  titleBack: '<svg viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 1.5 2 10l8 8.5"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2.5 7.2l3 3 6-6.4"/></svg>',
  globe: '<svg width="16" height="16" viewBox="0.4 0.4 15.2 15.2" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c1.7 1.8 2.6 3.9 2.6 6.2S9.7 12.4 8 14.2C6.3 12.4 5.4 10.3 5.4 8S6.3 3.6 8 1.8z"/></svg>',
  appearance: '<svg width="16" height="16" viewBox="0.4 0.4 15.2 15.2" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M8 1.8a6.2 6.2 0 0 0 0 12.4z" fill="currentColor"/></svg>',
  qr: '<svg width="16" height="16" viewBox="0.35 0.35 15.3 15.3" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="2" width="4.5" height="4.5"/><rect x="9.5" y="2" width="4.5" height="4.5"/><rect x="2" y="9.5" width="4.5" height="4.5"/><path d="M9.5 9.5h2v2M14 9.5v1.5M9.5 14h1.5M12.5 12.5H14V14"/></svg>',
  chevron: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5"/></svg>',
  layoutLandscape: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10" rx="1.5"/><path d="M6 3v10"/></svg>',
  layoutPortrait: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><rect x="3" y="1.5" width="10" height="13" rx="1.5"/><path d="M3 10h10"/></svg>',
  close: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5L9.5 9.5 M9.5 2.5L2.5 9.5"/></svg>',
  phone: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="6" y="2.5" width="8" height="15" rx="1.6"/><path d="M9 15h2"/></svg>',
  tablet: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="3.5" y="3" width="13" height="14" rx="1.6"/><path d="M9 15h2"/></svg>',
  virtualDevice: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="10" rx="1"/><path d="M10 13.5v3M7 16.5h6"/><rect x="8.2" y="5.6" width="3.6" height="5.8" rx=".7"/></svg>',
  laptop: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="4" y="4.5" width="12" height="8" rx="1"/><path d="M2.5 15.5h15"/></svg>',
  person: '<svg width="20" height="20" viewBox="1.9 1.9 16.2 16.2" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="10" cy="7" r="3.2"/><path d="M3.5 17c.8-3.3 3.3-5 6.5-5s5.7 1.7 6.5 5"/></svg>',
  plus: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>',
  minus: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 10h12"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="1.8"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.7A5.6 5.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a12 12 0 0 1-2.1 2.5M10 12.1a5.5 5.5 0 0 1-2 .4c-4 0-6.5-4.5-6.5-4.5a12 12 0 0 1 2.4-2.8M2.5 2.5l11 11"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>',
  // The groups of terminals, one over another: the overview's way to another group.
  groups: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M10 3.2 17 7l-7 3.8L3 7z"/><path d="m3 10.6 7 3.8 7-3.8"/><path d="m3 14.2 7 3.8 7-3.8"/></svg>',
  // A terminal's state on its program's icon: idle, waiting, done, new output.
  stateIdle: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.3 8h9.4" stroke-width="2.25"/></svg>',
  stateWarn: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.55v5" stroke-width="2.5"/><circle cx="8" cy="12" r="1.2" fill="currentColor" stroke="none"/></svg>',
  stateError: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" stroke-width="2.15"/></svg>',
  stateDone: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8 2.8 2.85 5.95-5.75" stroke-width="2.15"/></svg>',
  stateNew: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="currentColor" stroke="none"/></svg>',
  screen: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="10" rx="1"/><path d="M10 13.5v3M7 16.5h6"/></svg>',
  // A computer by its system, as solid marks beside the programs' own (Apple and Linux from Simple Icons, CC0).
  windows: '<svg class="os-windows" width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="6.6" height="6.6" rx=".35"/><rect x="3" y="10.4" width="6.6" height="6.6" rx=".35"/><rect x="10.4" y="3" width="6.6" height="6.6" rx=".35"/><rect x="10.4" y="10.4" width="6.6" height="6.6" rx=".35"/></svg>',
  macos: '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path transform="translate(2.08 1.88) scale(0.66)" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>',
  linux: '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path transform="translate(2.08 2.08) scale(0.66)" d="M12.504 0c-.155 0-.315.008-.48.021-4.226.333-3.105 4.807-3.17 6.298-.076 1.092-.3 1.953-1.05 3.02-.885 1.051-2.127 2.75-2.716 4.521-.278.832-.41 1.684-.287 2.489a.424.424 0 00-.11.135c-.26.268-.45.6-.663.839-.199.199-.485.267-.797.4-.313.136-.658.269-.864.68-.09.189-.136.394-.132.602 0 .199.027.4.055.536.058.399.116.728.04.97-.249.68-.28 1.145-.106 1.484.174.334.535.47.94.601.81.2 1.91.135 2.774.6.926.466 1.866.67 2.616.47.526-.116.97-.464 1.208-.946.587-.003 1.23-.269 2.26-.334.699-.058 1.574.267 2.577.2.025.134.063.198.114.333l.003.003c.391.778 1.113 1.132 1.884 1.071.771-.06 1.592-.536 2.257-1.306.631-.765 1.683-1.084 2.378-1.503.348-.199.629-.469.649-.853.023-.4-.2-.811-.714-1.376v-.097l-.003-.003c-.17-.2-.25-.535-.338-.926-.085-.401-.182-.786-.492-1.046h-.003c-.059-.054-.123-.067-.188-.135a.357.357 0 00-.19-.064c.431-1.278.264-2.55-.173-3.694-.533-1.41-1.465-2.638-2.175-3.483-.796-1.005-1.576-1.957-1.56-3.368.026-2.152.236-6.133-3.544-6.139zm.529 3.405h.013c.213 0 .396.062.584.198.19.135.33.332.438.533.105.259.158.459.166.724 0-.02.006-.04.006-.06v.105a.086.086 0 01-.004-.021l-.004-.024a1.807 1.807 0 01-.15.706.953.953 0 01-.213.335.71.71 0 00-.088-.042c-.104-.045-.198-.064-.284-.133a1.312 1.312 0 00-.22-.066c.05-.06.146-.133.183-.198.053-.128.082-.264.088-.402v-.02a1.21 1.21 0 00-.061-.4c-.045-.134-.101-.2-.183-.333-.084-.066-.167-.132-.267-.132h-.016c-.093 0-.176.03-.262.132a.8.8 0 00-.205.334 1.18 1.18 0 00-.09.4v.019c.002.089.008.179.02.267-.193-.067-.438-.135-.607-.202a1.635 1.635 0 01-.018-.2v-.02a1.772 1.772 0 01.15-.768c.082-.22.232-.406.43-.533a.985.985 0 01.594-.2zm-2.962.059h.036c.142 0 .27.048.399.135.146.129.264.288.344.465.09.199.14.4.153.667v.004c.007.134.006.2-.002.266v.08c-.03.007-.056.018-.083.024-.152.055-.274.135-.393.2.012-.09.013-.18.003-.267v-.015c-.012-.133-.04-.2-.082-.333a.613.613 0 00-.166-.267.248.248 0 00-.183-.064h-.021c-.071.006-.13.04-.186.132a.552.552 0 00-.12.27.944.944 0 00-.023.33v.015c.012.135.037.2.08.334.046.134.098.2.166.268.01.009.02.018.034.024-.07.057-.117.07-.176.136a.304.304 0 01-.131.068 2.62 2.62 0 01-.275-.402 1.772 1.772 0 01-.155-.667 1.759 1.759 0 01.08-.668 1.43 1.43 0 01.283-.535c.128-.133.26-.2.418-.2zm1.37 1.706c.332 0 .733.065 1.216.399.293.2.523.269 1.052.468h.003c.255.136.405.266.478.399v-.131a.571.571 0 01.016.47c-.123.31-.516.643-1.063.842v.002c-.268.135-.501.333-.775.465-.276.135-.588.292-1.012.267a1.139 1.139 0 01-.448-.067 3.566 3.566 0 01-.322-.198c-.195-.135-.363-.332-.612-.465v-.005h-.005c-.4-.246-.616-.512-.686-.71-.07-.268-.005-.47.193-.6.224-.135.38-.271.483-.336.104-.074.143-.102.176-.131h.002v-.003c.169-.202.436-.47.839-.601.139-.036.294-.065.466-.065zm2.8 2.142c.358 1.417 1.196 3.475 1.735 4.473.286.534.855 1.659 1.102 3.024.156-.005.33.018.513.064.646-1.671-.546-3.467-1.089-3.966-.22-.2-.232-.335-.123-.335.59.534 1.365 1.572 1.646 2.757.13.535.16 1.104.021 1.67.067.028.135.06.205.067 1.032.534 1.413.938 1.23 1.537v-.043c-.06-.003-.12 0-.18 0h-.016c.151-.467-.182-.825-1.065-1.224-.915-.4-1.646-.336-1.77.465-.008.043-.013.066-.018.135-.068.023-.139.053-.209.064-.43.268-.662.669-.793 1.187-.13.533-.17 1.156-.205 1.869v.003c-.02.334-.17.838-.319 1.35-1.5 1.072-3.58 1.538-5.348.334a2.645 2.645 0 00-.402-.533 1.45 1.45 0 00-.275-.333c.182 0 .338-.03.465-.067a.615.615 0 00.314-.334c.108-.267 0-.697-.345-1.163-.345-.467-.931-.995-1.788-1.521-.63-.4-.986-.87-1.15-1.396-.165-.534-.143-1.085-.015-1.645.245-1.07.873-2.11 1.274-2.763.107-.065.037.135-.408.974-.396.751-1.14 2.497-.122 3.854a8.123 8.123 0 01.647-2.876c.564-1.278 1.743-3.504 1.836-5.268.048.036.217.135.289.202.218.133.38.333.59.465.21.201.477.335.876.335.039.003.075.006.11.006.412 0 .73-.134.997-.268.29-.134.52-.334.74-.4h.005c.467-.135.835-.402 1.044-.7zm2.185 8.958c.037.6.343 1.245.882 1.377.588.134 1.434-.333 1.791-.765l.211-.01c.315-.007.577.01.847.268l.003.003c.208.199.305.53.391.876.085.4.154.78.409 1.066.486.527.645.906.636 1.14l.003-.007v.018l-.003-.012c-.015.262-.185.396-.498.595-.63.401-1.746.712-2.457 1.57-.618.737-1.37 1.14-2.036 1.191-.664.053-1.237-.2-1.574-.898l-.005-.003c-.21-.4-.12-1.025.056-1.69.176-.668.428-1.344.463-1.897.037-.714.076-1.335.195-1.814.12-.465.308-.797.641-.984l.045-.022zm-10.814.049h.01c.053 0 .105.005.157.014.376.055.706.333 1.023.752l.91 1.664.003.003c.243.533.754 1.064 1.189 1.637.434.598.77 1.131.729 1.57v.006c-.057.744-.48 1.148-1.125 1.294-.645.135-1.52.002-2.395-.464-.968-.536-2.118-.469-2.857-.602-.369-.066-.61-.2-.723-.4-.11-.2-.113-.602.123-1.23v-.004l.002-.003c.117-.334.03-.752-.027-1.118-.055-.401-.083-.71.043-.94.16-.334.396-.4.69-.533.294-.135.64-.202.915-.47h.002v-.002c.256-.268.445-.601.668-.838.19-.201.38-.336.663-.336zm7.159-9.074c-.435.201-.945.535-1.488.535-.542 0-.97-.267-1.28-.466-.154-.134-.28-.268-.373-.335-.164-.134-.144-.333-.074-.333.109.016.129.134.199.2.096.066.215.2.36.333.292.2.68.467 1.167.467.485 0 1.053-.267 1.398-.466.195-.135.445-.334.648-.467.156-.136.149-.267.279-.267.128.016.034.134-.147.332a8.097 8.097 0 01-.69.468zm-1.082-1.583V5.64c-.006-.02.013-.042.029-.05.074-.043.18-.027.26.004.063 0 .16.067.15.135-.006.049-.085.066-.135.066-.055 0-.092-.043-.141-.068-.052-.018-.146-.008-.163-.065zm-.551 0c-.02.058-.113.049-.166.066-.047.025-.086.068-.14.068-.05 0-.13-.02-.136-.068-.01-.066.088-.133.15-.133.08-.031.184-.047.259-.005.019.009.036.03.03.05v.02h.003z"/></svg>',
  // A row that opens a page.
  forward: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  // Go to: what the layer shows moves into its tool.
  goTo: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.500 8h8M7.500 4.500 11 8l-3.500 3.500M13.500 3v10"/></svg>',
  // Overview grid, also used when no tool is selected.
  tools: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2.500" y="2.500" width="4.500" height="4.500" rx="1.200"/><rect x="9" y="2.500" width="4.500" height="4.500" rx="1.200"/><rect x="2.500" y="9" width="4.500" height="4.500" rx="1.200"/><rect x="9" y="9" width="4.500" height="4.500" rx="1.200"/></svg>',
  // Desktop tools share a 12 × 12 drawing area plus a 1.2 stroke in the 16 × 16 viewBox.
  touchDirect: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8V3a1 1 0 0 1 2 0v4l5 1a1.25 1.25 0 0 1 1 1.25L13 13a1.5 1.5 0 0 1-1.5 1H7a2 2 0 0 1-1.5-.7L2.3 10a1 1 0 0 1 1.4-1.4L6 10z"/></svg>',
  trackpad: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.500"/><path d="M2 10h12M8 10v4"/></svg>',
  mouse: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><rect x="4.500" y="2" width="7" height="12" rx="3.500"/><path d="M8 4.500v2M2 6v4M14 6v4"/></svg>',
  keyboard: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.300"/><path d="M4.3 5h.01M6.8 5h.01M9.3 5h.01M11.7 5h.01M4.3 8h.01M6.8 8h.01M9.3 8h.01M11.7 8h.01M5.5 11h5"/></svg>',
  clipboard: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M5.8 3.3H4.5A1.3 1.3 0 0 0 3.2 4.6v8.1A1.3 1.3 0 0 0 4.5 14h7a1.3 1.3 0 0 0 1.3-1.3V4.6a1.3 1.3 0 0 0-1.3-1.3h-1.3"/><rect x="5.8" y="2" width="4.4" height="2.6" rx=".8"/></svg>',
  sound: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6v4h2l4 4V2L4 6zM10.5 6q2 2 0 4M12 4q4 4 0 8"/></svg>',
  soundOff: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6v4h2l4 4V2L4 6zM10.5 6.25l3.5 3.5M14 6.25l-3.5 3.5"/></svg>',
  // Sharper: a focus frame, never rays that read as loading.
  sharp: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3M9.6 8a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 1 1 3.2 0"/></svg>',
  smooth: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3.5q3-3 6 0t6 0M2 8q3-3 6 0t6 0M2 12.5q3-3 6 0t6 0"/></svg>',
  navBack: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M11 3.5 4.5 8 11 12.5z"/></svg>',
  navHome: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="8" cy="8" r="4.5"/></svg>',
  navRecents: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5"/></svg>',
  layouts: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M7.5 2.5v11M7.5 8H14"/></svg>',
  // Open in a window of its own: a window with an arrow leaving it.
  popout: thinIcon('<path d="M5 2H2v8h8V7M6 6l4.5-4.5M7 1.5h3.5V5"/>'),
  fullScreen: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>',
  pointerLock: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l5 12 1.8-5.2L14 7z"/></svg>',
  transfers: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 4v12m-3.4-3.5L6.5 16l3.4-3.5M13.5 16V4m-3.4 3.5L13.5 4l3.4 3.5"/></svg>',
  upload: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 10.500V2.800M4.800 5.800 8 2.600l3.200 3.200M2.800 10.500v2.700h10.400v-2.700"/></svg>',
  refresh: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.200 8a5.200 5.200 0 1 1-1.600-3.750M13.400 2.300v2.900h-2.900"/></svg>',
  drive: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><rect x="1.800" y="4.500" width="12.400" height="7" rx="1.500"/><path d="M4.300 8.900h2.200"/></svg>',
  // What a device is asked beside its screen: the tools' panel, a tree of elements, lines of a log.
  deviceTools: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.3"/><path d="M9.5 2v12M6.5 6l-2 2 2 2"/></svg>',
  elements: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2.5h5v3H2zM9.5 6.5H14v3H9.5zM9.5 11H14v3H9.5zM4.5 5.5v7h5M4.5 8h5"/></svg>',
  log: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11M2.5 6.5h7M2.5 9.5h11M2.5 12.5h5"/></svg>',
  pause: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 3.5v9M10.5 3.5v9"/></svg>',
  resume: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3.5 12 8l-7 4.5z"/></svg>',
  ai: '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M8 2c.5 3.600 2.400 5.500 6 6-3.600.5-5.500 2.400-6 6-.5-3.600-2.400-5.500-6-6 3.600-.5 5.500-2.400 6-6z"/></svg>',
  folder: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.5a1 1 0 0 1 1-1h4l1.6 1.8h7.4a1 1 0 0 1 1 1v8.2a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/></svg>',
  link: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M8.5 11.5l3-3"/><path d="M9.5 6.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7l-1.2 1.2"/><path d="M10.5 13.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7l1.2-1.2"/></svg>',
  disconnect: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 2H3.3A1.3 1.3 0 0 0 2 3.3v9.4A1.3 1.3 0 0 0 3.3 14H7M6 8h8m-3-3 3 3-3 3"/></svg>',
  rename: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.8 3.7l3.5 3.5L7.6 15.9l-4.1.6.6-4.1z"/><path d="M11 5.5l3.5 3.5"/></svg>',
  info: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7.2"/><path d="M10 9v5"/><path d="M10 6.2v.1"/></svg>',
  remove: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.5h13"/><path d="M8 5.5V3.8h4v1.7"/><path d="M5.2 5.5l.8 10.7h8l.8-10.7"/></svg>',
  command: keyboardIcon('<path d="m6 7 3 3-3 3m4.5 0H14"/>'),
  editCommand: keyboardIcon('<path d="m6.2 13.8.5-2.6 5.2-5.2 2.1 2.1-5.2 5.2zM10.6 7.3l2.1 2.1"/>'),
  compose: keyboardIcon('<path d="M6 7.5h8M6 11h3.5M13 10v4M11.8 10h2.4M11.8 14h2.4"/>'),
  picture: keyboardIcon('<circle cx="7" cy="7.6" r="1.4"/><path d="m3 14.6 4-3.8 3 2.7 2.6-2.4 4.4 3.9"/>'),
  // Hide keyboard: a keyboard with an arrow pointing down.
  hideKeyboard: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="19" height="11.5" rx="2"/><path d="M6 6.8h.01M9.3 6.8h.01M12.6 6.8h.01M15.9 6.8h.01M18 6.8h.01M6 10.6h.01M18 10.6h.01M9 10.6h6"/><path d="M8.5 18l3.5 3 3.5-3"/></svg>',
};

// A device's glyph (models/device-kind.js); without one, All computers.
export const deviceIcon = (device) => device ? ICONS[deviceGlyph(device)] ?? ICONS.screen : ICONS.sidebarMode;

export const spinner = () => h('span', { class: 'spinner', 'aria-hidden': 'true' }, h('i'));

// What a place shows when it has nothing to show, or could not get it (docs/design.md, Feedback): its title, a line,
// and at most two ways on. `over`: it covers the place's content (a tool's computer that cannot be shown).
export const emptyState = (text, { title, actions = [], over = false } = {}) => h('div', { class: 'empty', role: 'status', 'data-over': over ? '' : null },
  title ? h('h2', {}, title) : null,
  // Its line is always there, so a card filled in later (a record still loading) keeps its shape.
  h('p', {}, text),
  actions.length ? h('div', { class: 'empty-actions' }, actions.map(({ label, run, primary }) =>
    h('button', { class: `btn ${primary ? 'primary' : ''}`, type: 'button', onclick: run }, label))) : null);

// A row of a .list (styles/components/list.css): its icon, its name, the line under it and its end. With
// `onclick` the whole row is a button, with a forward icon when no end is supplied. Use null for no icon.
// `name` is a string (one line, … when long) or a node; `sub` and `end` are text, nodes or lists. `choice`: the row's
// own radio or checkbox, plain at its start (a label row answers a press anywhere on it).
export function listRow({ icon, choice, name, sub, end, onclick, link = false, dense = false, className = '', attrs = {}, tag = 'div' }) {
  const button = !!onclick;
  return h(button ? 'button' : tag, { class: `list-row${dense ? ' dense' : ''}${className ? ` ${className}` : ''}`, ...(button ? { type: 'button', onclick } : {}), ...attrs },
    choice ? h('span', { class: 'list-choice' }, choice) : null,
    icon ? h('span', { class: 'list-icon' }, typeof icon === 'string' ? svg(icon) : icon) : null,
    h('span', { class: 'list-text' },
      h('span', { class: `list-name${link ? ' link' : ''}` }, typeof name === 'string' ? h('span', { class: 'name', title: name }, name) : name),
      sub === undefined || sub === null ? null : h('span', { class: 'list-sub' }, sub)),
    end !== null && (end || button) ? h('span', { class: 'list-end' }, end || svg(ICONS.forward)) : null);
}

// One setting: what it is, a line under it (text or an element), and its control at the end.
// A switch row: its words, an optional line under them, the switch.
export function switchMarkup(id, withNote) {
  const label = h('span', { id: `setting-${id}-label`, class: withNote ? '' : 'tip-text' });
  const note = withNote && h('span', { class: 'sub', id: label.id + '-hint' });
  const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-labelledby': label.id, 'aria-describedby': note?.id,
    'data-keyboard-focus': true }, h('span'));
  return { el: h('label', { class: 'setting-row dense' }, note ? h('span', {}, label, note) : label, button), label, note, button };
}

// What a picker's button says, in the room of the widest of its choices: choosing moves nothing.
export const choiceLabel = (text, choices) => h('span', { class: 'steady tip-text', 'data-choices': choices.join('\n') }, text);

export const settingRow = (label, sub, control) => h('div', { class: 'setting-row' },
  h('div', {}, h('div', {}, label), sub === null || sub === undefined ? null : h('div', { class: 'sub' }, sub)),
  control);

export const notice = (children, { tag = 'div', ...attrs } = {}) =>
  h(tag, { class: 'notice', role: 'status', ...attrs }, children);

// The label names the single button whose press area covers the entry or drive.
export const entryOpen = (name, onclick, disabled = false) => h('button', {
  class: 'entry-open', type: 'button', disabled, title: name, 'data-keyboard-focus': true, onclick,
}, h('bdi', {}, name));

// File marks share the thumbnail box. Only known extensions choose a tint and a cutout.
const kinds = {
  image: ['png jpg jpeg webp gif bmp svg heic tif tiff avif', 'M5 17l4-5 3 3 3-4 4 6zM9 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0'],
  video: ['mp4 mov mkv avi webm m4v wmv', 'M9 7v11l8-5.5z'],
  audio: ['mp3 wav flac m4a ogg aac opus', 'M11 7l6-1v3l-4 1v5a3 3 0 1 1-2-2.8z'],
  archive: ['zip gz tgz tar rar 7z bz2 xz zst', 'M10 3h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2zm2 2h2v2h-2zm-2 3h4v6h-4z'],
  pdf: ['pdf', 'M5 10h4v5H7v3H5zM7 12v1h1v-1zM10 10h3l1 1v6l-1 1h-3zM11.5 12v4h1v-4zM15 10h4v2h-2v1h2v2h-2v3h-2z'],
  document: ['txt md rtf doc docx odt pages log', 'M6 9h9v2H6zm0 4h11v2H6zm0 4h8v2H6z'],
  sheet: ['csv tsv xls xlsx ods numbers', 'M6 9h5v4H6zm7 0h5v4h-5zM6 15h5v4H6zm7 0h5v4h-5z'],
  slides: ['ppt pptx odp key', 'M6 9h12v7h-5v3h-2v-3H6z'],
  code: ['js jsx ts tsx mjs py go rs java html css json xml yaml yml c cpp h rb php sh sql toml', 'M10 8v3l-3 2 3 2v3l-6-5zm4 0 6 5-6 5v-3l3-2-3-2z'],
  installer: ['exe msi dmg pkg deb rpm apk app bat cmd', 'M11 7h2v6h4l-5 5-5-5h4z'],
  link: ['lnk url webloc', 'M8 8h9v9l-3-3-6 6-2-2 6-6z'],
  other: ['', ''],
};
const extensions = new Map(Object.entries(kinds).flatMap(([kind, [list]]) => list.split(' ').map(ext => [ext, kind])));

export function entryIcon(type, name = '') {
  const kind = type === 'file' ? extensions.get(/\.([^.]+)$/.exec(name)?.[1].toLowerCase()) ?? 'other' : type;
  const path = kind === 'folder' ? 'M0 5q0-2 2-2h7l3 3h10q2 0 2 2v11q0 2-2 2H2q-2 0-2-2z'
    : 'M3 2Q3 0 5 0h10l6 6v16q0 2-2 2H5q-2 0-2-2zM15 1v5h5z' + (kinds[kind] ?? kinds.other)[1];
  const mark = svg('<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" stroke-width="0"><path d="' + path + '"/></svg>');
  return h('span', { class: 'files-icon ' + type, 'data-kind': kind, 'aria-hidden': 'true' }, mark);
}
