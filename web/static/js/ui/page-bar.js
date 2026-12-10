import { h } from '../dom.js';

// The bar at the top of a full page: a button and a title, in either order, with more controls at the end.
// Every page that has one takes its height, margins and type from here (design.css .page-bar).
export const pageBar = ({ class: extra, title, leading, trailing = [] }) =>
  h('header', { class: extra ? 'page-bar ' + extra : 'page-bar' }, leading,
    typeof title === 'string' ? h('h1', { class: 'page-bar-title' }, title) : title, trailing);
