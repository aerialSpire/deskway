import { h, svg } from '../dom.js';
import { t } from '../i18n.js';
import { ICONS } from './controls.js';

// The way back beside a title: its mark stands on the content's left edge, the room to press around it is unseen.
export const titleBack = (onclick, { label = t('nav.back'), icon = ICONS.titleBack, ...attrs } = {}) =>
  h('button', { class: 'title-back', type: 'button', 'aria-label': label, onclick, ...attrs }, svg(icon));

// The same at the start of a page bar, where a keyboard reaches it.
export const barBack = (onclick, { label = t('common.back'), ...options } = {}) =>
  titleBack(onclick, { label, title: label, 'data-keyboard-focus': true, ...options });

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
        onBack ? titleBack(onBack) : null,
        h('span', { class: 'title-text' }, title)),
      beside,
      end ? h('div', { class: 'heading-end' }, end) : null));
