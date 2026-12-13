// The five ways the controller waits (docs/design.md, Waiting). Each has one look, made here only; pages and tools never
// draw a wait of their own (tests/unit/frontend-structure.test.mjs).
//
// 1. Starting and updating (the app itself downloading): the start screen of index.html and client.js.
// 2. A place's content not there yet (a page's data, a folder, the drives, a desktop's picture, a record): waitingCard,
//    then the content once settled (showWhenSettled, or a page's redraw asking settled). Nothing within WAIT_DELAY
//    shows at all; once shown, the card stays at least WAIT_MIN, and the content comes in with a fade. Empty and
//    failed are the same card (emptyState in controls.js; failedCard with its Retry).
// 3. An item's value not there yet, in a list already shown: the item in its final size, PENDING for a value and
//    pendingPicture for a picture, replaced in place.
// 4. An action pressed and running: busy(button, work), the control busy until it ends; its outcome is a toast.
// 5. Something in use, lost and coming back: recovering(id, text) keeps one lasting toast until recovered(id); the
//    content stays, dimmed by its own owner ([data-recovering]).
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { emptyState, spinner } from './controls.js';
import { hideToast, toast } from './toast.js';

const WAIT_DELAY = 300;
const WAIT_MIN = 500;

// 2: the card in the place, with what is waited for (Loading by default).
export const loadingText = () => t('common.loading');

export function waitingCard(text, { over = false } = {}) {
  const card = emptyState(text ?? loadingText(), { over });
  if (text == null) card.querySelector('p').setAttribute('data-i18n', 'common.loading');
  card.setAttribute('data-state', 'loading');
  card.setAttribute('data-since', String(performance.now()));
  card.prepend(spinner());
  return card;
}

// 2: the place could not get its content: why, and Retry.
export const failedCard = (text, retry) => emptyState(text, { actions: retry ? [{ label: t('common.retry'), run: retry }] : [] });

// How long a card must still stay: none if it never showed, else what is left of WAIT_MIN.
const stillShown = (place) => left(place?.querySelector('[data-state="loading"]'));
function left(card) {
  if (!card) return 0;
  const shownFor = performance.now() - Number(card.getAttribute('data-since')) - WAIT_DELAY;
  return shownFor < 0 ? 0 : Math.max(0, WAIT_MIN - shownFor);
}

const pending = new WeakMap();
// 2: whether the place may show its content now. If its card must stay a while, `redraw` is called when it may go
// (the latest call wins) and the answer is no. When the content replaces a card, it comes in with a fade.
export function settled(place, redraw) {
  clearTimeout(pending.get(place));
  pending.delete(place);
  const wait = stillShown(place);
  if (wait) {
    pending.set(place, setTimeout(() => { pending.delete(place); redraw(); }, wait));
    return false;
  }
  if (place?.querySelector('[data-state="loading"]')) {
    queueMicrotask(() => { for (const child of place.children) if (!child.matches('[data-state="loading"]')) child.toggleAttribute('data-arriving', true); });
  }
  return true;
}

// 2: puts the content in `place` by `show()` as soon as its card may go.
export function showWhenSettled(place, show) {
  if (settled(place, () => showWhenSettled(place, show))) show();
}

// 2, for a place that keeps its content element (a folder's rows): start() puts the card before it and hides it,
// end() takes the card away once it may go and shows the content, coming in.
export function waitSlot(content, text) {
  let card = null, timer;
  const end = (after) => {
    clearTimeout(timer);
    const wait = left(card);
    if (wait) { timer = setTimeout(() => end(after), wait); return; }
    if (card) content.toggleAttribute('data-arriving', true);
    card?.remove();
    card = null;
    content.hidden = false;
    after?.();
  };
  return {
    start() { clearTimeout(timer); card?.remove(); card = waitingCard(text); content.before(card); content.hidden = true; },
    end,
    get waiting() { return !!card; },
  };
}

// 3: a value not known yet, and a picture not here yet: the item keeps its size.
export const PENDING = '—';
export const pendingPicture = (text = t('thumb.loading'), of = '') => h('span', { class: 'pending-picture', 'data-placeholder': of }, text);
// In a new language, the pictures still coming under `root` say so in it.
export function relabelPending(root) {
  for (const wait of root.querySelectorAll('.pending-picture')) wait.textContent = t('thumb.loading');
}

// 4: the control that started the action is busy until it ends, then itself again; what `work` returns is returned.
export async function busy(button, work) {
  if (!button || button.hasAttribute('aria-busy')) return work();
  const mark = spinner();
  button.setAttribute('aria-busy', 'true');
  button.disabled = true;
  button.prepend(mark);
  try { return await work(); }
  finally {
    mark.remove();
    button.removeAttribute('aria-busy');
    button.disabled = false;
  }
}

// 5: one lasting line while something comes back, gone when it is back.
export const recovering = (id, text) => toast(text, { id });
export const recovered = (id) => hideToast(id);
