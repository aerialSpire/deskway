import { pointerDrag } from './pointer-drag.js';

// Only boundaries between adjacent parts get a spectrum line.
export function dragDivider(divider, { axis, ...drag }) {
  divider.dataset.seam = axis;
  pointerDrag(divider, drag);
}
