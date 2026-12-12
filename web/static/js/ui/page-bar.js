import { h, svg } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { ICONS } from './controls.js';

// The way back beside a title: its mark stands on the content's left edge, the room to press around it is unseen.
export const titleBack = (onclick, { label = t('nav.back'), icon = ICONS.titleBack, ...attrs } = {}) =>
  h('button', { class: 'title-back', type: 'button', 'aria-label': label, onclick, ...attrs }, svg(icon));

// The same at the start of a page bar, where a keyboard reaches it.
export const barBack = (onclick, { label = t('common.back'), ...options } = {}) =>
  titleBack(onclick, { label, title: label, 'data-keyboard-focus': true, ...options });

// The bar at the top of a full page: a button and a title, in either order, with more controls at the end.
// Every page that has one takes its height, margins and type from here (styles/components/page-bar.css).
export const pageBar = ({ class: extra, title, leading, trailing = [] }) =>
  h('header', { class: extra ? 'page-bar ' + extra : 'page-bar' }, leading,
    typeof title === 'string' ? h('h1', { class: 'page-bar-title' }, title) : title, trailing);

// A page's title area: the way back, the title, what follows it (`beside`) and what sits at the far end of its row
// (`end`). One component for every page and the workspace's lists; `set` changes it in place, so nothing around it is
// drawn again.
export function titleArea({ onBack } = {}) {
  const back = onBack ? titleBack(() => onBack()) : null;
  const text = h('span', { class: 'title-text' });
  const besideSlot = h('div', { class: 'heading-beside' });
  const endSlot = h('div', { class: 'heading-end' });
  const el = h('div', { class: 'heading' },
    h('div', { class: 'heading-row' }, h('h1', { tabindex: '-1', 'data-keyboard-focus': '' }, back, text), besideSlot, endSlot));
  const area = {
    el,
    set({ title, beside = [], end = [] }) {
      if (text.textContent !== title) text.textContent = title;
      besideSlot.replaceChildren(...[beside].flat().filter(Boolean));
      endSlot.replaceChildren(...[end].flat().filter(Boolean));
      besideSlot.hidden = !besideSlot.childElementCount;
      endSlot.hidden = !endSlot.childElementCount;
      return area;
    },
  };
  return area;
}

export const pageHeading = (title, { onBack, beside = null, end = null } = {}) =>
  titleArea({ onBack }).set({ title, beside, end }).el;
