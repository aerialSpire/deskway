// The page's one way of saying something in passing (docs/design.md, Feedback): a line near the top of what is shown,
// over it, never pushing it. A passing line goes after a while or when another replaces it; a lasting one, named by
// `id` (the server being reached again), stays until it is taken away. Lasting lines stand above the passing one.
// What needs an answer is a dialog; what a place shows when it has nothing to show is its state card (emptyState).
import { h } from '../core/dom.js';

const PASSING_MS = 4000;
let region, passing, timer;
const lasting = new Map();

// In full screen only the element shown is drawn: the lines go there, and back to the page after.
const home = () => document.fullscreenElement ?? document.body;

// Older browsers cannot use the toolbar as a CSS anchor. Supply its bottom edge in the same units.
const needsMeasurement = !globalThis.CSS?.supports?.('top: anchor(bottom)');
function measureToolbar() {
  if (!region.childElementCount) return;
  const bars = home().querySelectorAll('.session > .toolbar');
  const bottom = Math.max(0, ...Array.from(bars, bar => bar.getBoundingClientRect().bottom));
  region.style.setProperty('--toolbar-bottom', bottom + 'px');
}

function draw() {
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.addEventListener('fullscreenchange', draw);
    if (needsMeasurement) window.addEventListener('resize', measureToolbar);
  }
  if (region.parentElement !== home()) home().append(region);
  region.replaceChildren(...lasting.values(), ...(passing ? [passing] : []));
  if (needsMeasurement) measureToolbar();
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
