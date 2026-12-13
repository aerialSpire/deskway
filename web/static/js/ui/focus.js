const textFields = 'textarea, input:is(:not([type]), [type="text"], [type="search"], [type="password"], [type="email"], [type="tel"], [type="url"], [type="number"], [type="date"])';
const typingPlaces = `${textFields}, [data-typing-target]`;
const focusPlaces = `${typingPlaces}, [data-keyboard-focus], .password-toggle`;
const ownTab = '[data-typing-target], .xterm-helper-textarea';
const controls = 'button, input, select, a[href], summary, label, [tabindex], [role="button"], [role="tab"]';

export const isTextField = (el) => el?.matches?.(textFields);
export const isTypingPlace = (el) => el?.matches?.(typingPlaces);

export function activeDialog() {
  return [...document.querySelectorAll('dialog:modal')].at(-1) ?? [...document.querySelectorAll('[aria-modal="true"]')]
    .findLast((el) => el.getClientRects().length && !el.closest('[hidden], [inert]'));
}

export function installFocusRule() {
  // Disabled controls can drop the typing focus without dispatching mousedown.
  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest(':disabled')) event.preventDefault();
  }, true);

  document.addEventListener('mousedown', (event) => {
    if (!event.isTrusted) return;
    const target = event.target;
    const control = target.closest(controls);
    if (isTypingPlace(control) || isTypingPlace(control?.control)) return;
    if (control || (isTypingPlace(document.activeElement) && getComputedStyle(target).userSelect === 'none')) {
      event.preventDefault();
    }
  }, true);

  // Some native controls, such as a checkbox activated through its label, focus on click.
  document.addEventListener('focus', (event) => {
    const el = event.target;
    if (el === document.body || el === activeDialog() || el.matches(focusPlaces)) return;
    el.blur();
    if (isTypingPlace(event.relatedTarget)) event.relatedTarget.focus({ preventScroll: true });
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    const active = document.activeElement;
    const surface = activeDialog() ?? document.querySelector('[role="dialog"]:popover-open');
    if (active?.matches(ownTab)) {
      if (!surface) return;
      // The foreground panel owns this key even if the terminal or desktop still has focus.
      event.stopPropagation();
    }
    event.preventDefault();
    const fields = [...(surface ?? document).querySelectorAll(focusPlaces)]
      .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert], [hidden]') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
    const index = fields.indexOf(active);
    const next = index < 0 ? (event.shiftKey ? fields.at(-1) : fields[0])
      : fields[(index + (event.shiftKey ? -1 : 1) + fields.length) % fields.length];
    if (next && next !== active) next.focus();
  }, true);
}
