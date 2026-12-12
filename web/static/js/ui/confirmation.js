import { h, svg } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { ICONS } from './controls.js';
import { activeDialog, isTypingPlace } from './focus.js';

export function showDialog(surface) {
  surface.showModal();
  if (!isTypingPlace(document.activeElement) && document.activeElement !== surface) {
    surface.focus({ preventScroll: true });
  }
}

// The × at a dialog's top corner does what its cancelling button does. It comes last in the tab order.
export function dialogClose(parent, close) {
  parent.append(h('button', { type: 'button', class: 'btn text icon compact dialog-close', 'data-keyboard-focus': true,
    'aria-label': t('common.close'), 'data-i18n-attr': 'aria-label=common.close', onclick: close }, svg(ICONS.close)));
}

const bindings = new WeakMap();
let listening = false;

export function dialogKeys(surface, { enter, escape }) {
  bindings.set(surface, { enter, escape });
  if (surface.tagName === 'DIALOG') surface.addEventListener('cancel', (event) => {
    event.preventDefault();
    escape?.();
  });
  if (listening) return;
  listening = true;
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const surface = activeDialog() ?? document.body;
    const actions = bindings.get(surface);
    if (!actions || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    if (event.key === 'Enter' && surface.contains(event.target) && isTypingPlace(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    actions[event.key === 'Enter' ? 'enter' : 'escape']?.();
  }, true);
}
