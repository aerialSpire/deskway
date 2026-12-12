import { h, svg } from '../core/dom.js';

import { ICONS } from './controls.js';

const { eye, eyeOff } = ICONS;

const revealed = new Map();
let viewObserver;

function hideRevealed(matches) {
  for (const [input, hide] of revealed) {
    if (matches(input)) hide();
  }
}

function watchRevealed() {
  if (!viewObserver) {
    viewObserver = new MutationObserver(() => hideRevealed((input) => !input.isConnected || input.closest('[hidden], [inert]')));
    document.addEventListener('submit', (event) => hideRevealed((input) => input.form === event.target), true);
    window.addEventListener('pagehide', () => hideRevealed(() => true));
  }
  if (!revealed.size) {
    viewObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'inert'] });
  }
}

// Keep the same input and its autocomplete attributes, including when wrapping existing markup.
export function passwordField(input, t) {
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('autocorrect', 'off');
  const icons = [svg(eye), svg(eyeOff)];
  const button = h('button', {
    class: 'btn icon compact password-toggle', type: 'button',
    onmousedown: (event) => event.preventDefault(),
    onclick: () => {
      const { selectionStart, selectionEnd, selectionDirection } = input;
      setVisible(input.type === 'password');
      input.focus({ preventScroll: true });
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    },
  });
  const el = h('span', { class: 'input password-field' });
  input.parentElement?.insertBefore(el, input);
  el.append(input, button);

  const hide = () => setVisible(false);
  const translate = () => button.setAttribute('aria-label', t(input.type === 'text' ? 'password.hide' : 'password.show'));
  function setVisible(visible) {
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(visible));
    button.replaceChildren(icons[visible ? 1 : 0]);
    translate();
    if (visible) {
      watchRevealed();
      revealed.set(input, hide);
    } else if (revealed.delete(input) && !revealed.size) viewObserver.disconnect();
  }
  hide();
  return { el, hide, translate };
}
