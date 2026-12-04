// A button of the session toolbar, for every module that puts one in it: a compact text button
// (design.css .btn); the bar sets its size (style.css .toolbar).
//
// Public surface: toolButton(attrs, ...children).
import { h } from '../dom.js';

export const toolButton = (attrs, ...children) =>
  h('button', { type: 'button', ...attrs, class: `btn text compact tool${attrs.class ? ` ${attrs.class}` : ''}` }, ...children);
