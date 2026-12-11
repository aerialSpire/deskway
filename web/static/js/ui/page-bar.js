import { h, svg } from '../dom.js';
import { t } from '../i18n.js';
import { ICONS } from './controls.js';

// The bar at the top of a full page: a button and a title, in either order, with more controls at the end.
// Every page that has one takes its height, margins and type from here (design.css .page-bar).
export const pageBar = ({ class: extra, title, leading, trailing = [] }) =>
  h('header', { class: extra ? 'page-bar ' + extra : 'page-bar' }, leading,
    typeof title === 'string' ? h('h1', { class: 'page-bar-title' }, title) : title, trailing);

// `beside` follows the title and `end` sits at the far end of its row.
export const pageHeading = (title, { onBack, beside = null, end = null } = {}) =>
  h('div', { class: 'heading' },
    h('div', { class: 'heading-row' },
      h('h1', { tabindex: '-1', 'data-keyboard-focus': '' },
        onBack ? h('button', { class: 'title-back', type: 'button', 'aria-label': t('nav.back'), onclick: onBack }, svg(ICONS.titleBack)) : null,
        h('span', { class: 'title-text' }, title)),
      beside,
      end ? h('div', { class: 'heading-end' }, end) : null));
