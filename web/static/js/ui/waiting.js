// The five ways the controller waits (docs/design.md, Waiting). Each has one look, made here only; pages and tools never
// draw a wait of their own (tests/unit/frontend-structure.test.mjs).
//
// 1. Starting and updating (the app itself downloading): the start screen of index.html and client.js.
// 2. Waiting in a content area uses its own ground. CSS delays the mark, never the content.
// 3. An item's value not there yet, in a list already shown: the item in its final size, PENDING for a value and
//    pendingPicture for a picture, replaced in place.
// 4. An action pressed and running: busy(button, work), the control busy until it ends; its outcome is a toast.
// 5. Connection recovery stays on the computer status or app bar.
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { emptyState, spinner } from './controls.js';

export const loadingText = () => t('common.loading');

export function waitingCard(text, { over = false } = {}) {
  return h('div', { role: 'status', 'data-state': 'loading', 'data-over': over ? '' : null },
    spinner(), h('p', { 'data-i18n': text == null ? 'common.loading' : null }, text ?? loadingText()));
}

export function inlineWait(label, { class: extra, ...attrs } = {}) {
  return h('span', { class: extra ? 'inline-wait ' + extra : 'inline-wait', role: 'status', ...attrs },
    spinner(), h('span', { class: 'wait-label' }, label));
}

// 2: the place could not get its content: why, and Retry.
export const failedCard = (text, retry) => emptyState(text, { actions: retry ? [{ label: t('common.retry'), run: retry }] : [] });

// Preserve the list and its scroll position while a folder is opening.
export function waitSlot(content) {
  const waiting = waitingCard();
  content.before(waiting);
  waiting.hidden = true;
  return {
    start() { waiting.hidden = false; content.hidden = true; },
    end() { waiting.hidden = true; content.hidden = false; },
    get waiting() { return !waiting.hidden; },
  };
}

// 3: a value not known yet, and a picture not here yet: the item keeps its size.
export const PENDING = '—';
export const pendingPicture = (text = t('thumb.loading'), of = '') => inlineWait(text, { class: 'pending-picture', 'data-placeholder': of });
// In a new language, the pictures still coming under `root` say so in it.
export function relabelPending(root) {
  for (const wait of root.querySelectorAll('.pending-picture > .wait-label')) wait.textContent = t('thumb.loading');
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
