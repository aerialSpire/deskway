// The view frame: where every tool shows, the terminals' panes included. The frame follows the layout, never the tool:
// carved out of the bar's ground in an installed landscape window (as the terminals' tab view), invisible in a browser
// page, absent in portrait (styles/frames/view-frame.css). A tool says only what it shows:
// - one thing (a computer's folders, its desktop, the drives): singleView(), one content card filling the frame;
// - several things (the screens, the AI's sections): setView(), their own cards in a list the frame scrolls.
// The content card is the terminals' pane card (styles/tools/terminal/panes.css), on the surface; portrait shows it full screen.
//
// Public surface: viewFrame(tool) → element, singleView() → { el, card }, setView(className, ...children) → element.
import { h } from '../../core/dom.js';

export const viewFrame = (tool) => h('main', { class: 'tool-area view-frame', 'data-tool-area': tool, hidden: true });

// Its content goes in `card`; `el` is shown or hidden as a whole.
export function singleView() {
  const card = h('div', { class: 'view-card' });
  return { el: h('div', { class: 'view-single' }, card), card };
}

export const setView = (className, ...children) => h('div', { class: `view-set ${className}` }, ...children);
