// The page's one way of saying something in passing (docs/design.md, Feedback): a line at the bottom of what is shown,
// over it, never pushing it. A passing line goes after a while or when another replaces it; a lasting one, named by
// `id` (the server being reached again), stays until it is taken away. Lasting lines stand above the passing one.
// What needs an answer is a dialog; what a place shows when it has nothing to show is its state card (emptyState).
import { h } from '../core/dom.js';

const PASSING_MS = 4000;
let region, passing, timer;
const lasting = new Map();

// In full screen only the element shown is drawn: the lines go there, and back to the page after.
const home = () => document.fullscreenElement ?? document.body;
function draw() {
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.addEventListener('fullscreenchange', draw);
  }
  if (region.parentElement !== home()) home().append(region);
  region.replaceChildren(...lasting.values(), ...(passing ? [passing] : []));
}

const line = (text) => h('div', { class: 'toast' }, text);

export function toast(text, { id } = {}) {
  if (id) {
    if (lasting.get(id)?.textContent === text) return;
    lasting.set(id, line(text));
  } else {
    clearTimeout(timer);
    passing = line(text);
    timer = setTimeout(() => { passing = undefined; draw(); }, PASSING_MS);
  }
  draw();
}

export function hideToast(id) {
  if (lasting.delete(id)) draw();
}
