// A search field with its mark at the start: the sidebar's, and the filters over a device's apps and log.
import { h, svg } from '../core/dom.js';
import { ICONS } from './controls.js';

export function searchField({ class: extra = '', ...attrs } = {}) {
  const field = h('input', { type: 'search', class: 'input', autocomplete: 'off', spellcheck: 'false', ...attrs });
  return { el: h('div', { class: `search-field ${extra}`.trim() }, svg(ICONS.search), field), field };
}
