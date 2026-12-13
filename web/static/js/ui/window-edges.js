import { h } from '../core/dom.js';
import { pointerDrag } from './pointer-drag.js';

const EDGES = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'];

// The bar moves the window. Its transparent sides and corners resize it.
export function windowEdges(frame, bar, handlers) {
  pointerDrag(bar, handlers('move'));
  for (const edge of EDGES) {
    const zone = h('div', { class: 'window-edge', 'data-edge': edge, 'aria-hidden': 'true' });
    pointerDrag(zone, handlers(edge));
    frame.append(zone);
  }
}
