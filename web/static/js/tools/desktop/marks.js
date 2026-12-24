// What is pointed out over the remote picture: where an AI client presses and moves while it acts (control ai-act), and
// the element chosen in the device's Elements view. A layer over the picture, as large as the picture is shown and
// zoomed; it takes no input, and is no part of any screenshot or recording.
//
// Public surface: ScreenMarks(s): el, place({ left, top, width, height }), act(message), point({ display, area } | null), refresh().
import { h } from '../../core/dom.js';
import { reducedMotion } from '../../core/env.js';

// A mark stays this long after what it shows has ended.
const LINGER = 1000;
// An action said to take longer than this is not followed to its end.
const LONGEST = 10_000;
const SVG = 'http://www.w3.org/2000/svg';
const percent = (fraction) => `${fraction * 100}%`;
const at = ({ x, y }) => ({ left: percent(x), top: percent(y) });

function areaMark({ x, y, w, h: height }, extra = '') {
  const el = h('div', { class: `screen-mark-area ${extra}`.trim() });
  Object.assign(el.style, { ...at({ x, y }), width: percent(w), height: percent(height) });
  return el;
}

// One finger's points, in order: a press where there is one, its way with the finger moving along it otherwise.
function fingerMarks(points, ms) {
  const finger = h('div', { class: 'screen-mark-finger' });
  Object.assign(finger.style, at(points.at(-1)));
  if (points.length === 1) return [finger];
  const way = document.createElementNS(SVG, 'svg'), line = document.createElementNS(SVG, 'polyline');
  way.setAttribute('viewBox', '0 0 1 1');
  way.setAttribute('preserveAspectRatio', 'none');
  way.setAttribute('class', 'screen-mark-way');
  line.setAttribute('points', points.map(({ x, y }) => `${x},${y}`).join(' '));
  way.append(line);
  if (ms && !reducedMotion()) finger.animate(points.map(at), { duration: ms });
  return [way, finger];
}

export class ScreenMarks {
  constructor(s) {
    this.s = s;
    this.chosen = h('div', { class: 'screen-mark-chosen' });
    this.el = h('div', { class: 'screen-marks', 'aria-hidden': 'true' }, this.chosen);
  }

  place({ left, top, width, height }) {
    Object.assign(this.el.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }

  shows(display) {
    const { current } = this.s.displays;
    return current == null || current === display;
  }

  act({ display, points = [], area, ms }) {
    if (!this.shows(display)) return;
    const fingers = new Map();
    for (const point of points) fingers.set(point.i, [...fingers.get(point.i) ?? [], point]);
    const lasts = Math.min(Math.max(ms, 0), LONGEST);
    const mark = h('div', { class: 'screen-mark' }, area && areaMark(area), ...[...fingers.values()].flatMap((way) => fingerMarks(way, lasts)));
    this.el.append(mark);
    setTimeout(() => mark.remove(), lasts + LINGER);
  }

  point(pointed) {
    this.pointed = pointed;
    this.refresh();
  }

  // Another display is shown.
  refresh() {
    const { pointed } = this;
    this.chosen.replaceChildren(...pointed && this.shows(pointed.display) ? [areaMark(pointed.area, 'chosen')] : []);
  }
}
