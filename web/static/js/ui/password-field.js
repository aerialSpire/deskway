import { h, svg } from '../core/dom.js';

const eye = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="1.8"/></svg>';
const eyeOff = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.7A5.6 5.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a12 12 0 0 1-2.1 2.5M10 12.1a5.5 5.5 0 0 1-2 .4c-4 0-6.5-4.5-6.5-4.5a12 12 0 0 1 2.4-2.8M2.5 2.5l11 11"/></svg>';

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
