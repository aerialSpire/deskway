// Dialogs: one at a time, in the dialog layer over the page (or over the session in full
// screen). When one closes, whatever waits for the layer (an approval) gets its turn.
import { h } from '../core/dom.js';
import { reducedMotion } from '../core/env.js';
import { t } from '../core/i18n.js';
import { dialogClose, dialogKeys } from './confirmation.js';
import { isTextField, isTypingPlace } from './focus.js';
import { busy } from './waiting.js';

// An error whose message is meant for the person, as opposed to one from the browser.
export const shownError = (key) => Object.assign(new Error(t(key)), { shown: true });

export function createDialogs(root, errorText) {
  let afterClose = () => {};

  // Called after a dialog is answered or cancelled.
  function onDialogClosed(fn) { afterClose = fn; }

  const dialogOpen = () => root.childElementCount > 0;

  let typingBeforeDialog;
  let dialogSurface;
  let dialogObserver;
  let dialogCleanup;

  function replaceDialogCleanup(next) {
    const previous = dialogCleanup;
    dialogCleanup = next;
    previous?.();
  }

  function keepDialogFocus() {
    const active = document.activeElement;
    if (dialogSurface && (!dialogSurface.contains(active) || active.matches(':disabled') || active.closest('[hidden]'))) {
      dialogSurface.focus({ preventScroll: true });
    }
  }

  function restoreTypingFocus() {
    if (!dialogSurface || dialogOpen()) return;
    dialogSurface = null;
    dialogObserver.disconnect();
    document.removeEventListener('focusin', keepDialogFocus);
    const previous = typingBeforeDialog;
    typingBeforeDialog = null;
    replaceDialogCleanup();
    previous?.focus({ preventScroll: true });
  }

  function closeDialogs() {
    const overlay = root.firstElementChild;
    if (overlay?.getAnimations && !reducedMotion()) {
      overlay.style.setProperty('--dialog-leave-opacity', getComputedStyle(overlay).opacity);
      overlay.style.setProperty('--dialog-leave-offset', getComputedStyle(overlay.firstElementChild).translate);
      overlay.inert = true;
      overlay.setAttribute('aria-hidden', 'true');
      // Move the outgoing surface out of the active layer before restoring focus or opening its successor.
      root.after(overlay);
      overlay.classList.add('dialog-leaving');
      Promise.allSettled(overlay.getAnimations().map(({ finished }) => finished)).then(() => overlay.remove());
    }
    root.replaceChildren();
    restoreTypingFocus();
  }

  function openDialog(surface, onClose) {
    if (!dialogSurface) {
      const active = document.activeElement;
      typingBeforeDialog = isTypingPlace(active) ? active : null;
      // A dialog can hide its field or remove its overlay after an asynchronous action.
      dialogObserver ??= new MutationObserver(() => {
        if (dialogOpen()) keepDialogFocus();
        else restoreTypingFocus();
      });
      dialogObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
    }
    surface.tabIndex = -1;
    const overlay = h('div', { class: 'overlay' }, surface);
    root.replaceChildren(overlay);
    dialogSurface = surface;
    replaceDialogCleanup(onClose);
    // During a pointer focus transfer, activeElement can still be body until the new field receives focus.
    surface.addEventListener('focusout', event => {
      if (!surface.contains(event.relatedTarget)) queueMicrotask(keepDialogFocus);
    });
    document.addEventListener('focusin', keepDialogFocus);
    const field = [...surface.querySelectorAll('input, textarea')]
      .find((el) => isTextField(el) && !el.matches(':disabled') && el.getClientRects().length);
    (field ?? surface).focus({ preventScroll: true });
    return overlay;
  }

  // `text` is a string or an element; each action is { label, primary, danger, disabled, run }. The first one is
  // the answer that changes nothing, and × gives it. `mustAnswer`: no such answer exists.
  function dialog(title, text, actions, { mustAnswer = !actions.length } = {}) {
    const buttons = actions.filter(Boolean).map((a) => h('button', {
      class: ['btn compact', a.primary && 'primary', a.danger && 'danger'].filter(Boolean).join(' '),
      disabled: a.disabled, 'data-keyboard-focus': true,
      onclick: () => { closeDialogs(); if (a.run) a.run(); afterClose(); },
    }, a.label));
    const surface = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title),
      typeof text === 'string' ? h('p', {}, text) : text,
      buttons.length ? h('div', { class: 'dialog-actions' }, buttons) : null);
    if (!mustAnswer) dialogClose(surface, () => {
      if (buttons.length) buttons[0].click();
      else { closeDialogs(); afterClose(); }
    });
    dialogKeys(surface);
    return openDialog(surface);
  }

  // A dialog that only tells something, closed with “OK”; `primary` makes that the main
  // button, `also` is one more action beside it.
  const gotIt = (title, text, { primary = false, also = null } = {}) =>
    dialog(title, text, [{ label: t('common.gotIt'), primary }, also]);

  // A small form in a dialog: fields, an error line, and a submit that may fail and stay open.
  // `submit` returns { title, text } to show when done, a function that opens the dialog that
  // follows, or nothing to just close. onClose runs on dismissal, success, and replacement.
  function formDialog(title, intro, fields, submitLabel, submit, { onClose } = {}) {
    const cancel = () => { closeDialogs(); afterClose(); };
    const error = h('div', { class: 'error', role: 'alert' });
    const go = h('button', { class: 'btn primary compact', type: 'submit' }, submitLabel);
    const form = h('form', {
      class: 'dialog form', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        await busy(go, async () => {
          try {
            const done = await submit();
            closeDialogs();
            if (typeof done === 'function') done();
            else if (done) gotIt(done.title, done.text);
            else afterClose();
          } catch (err) {
            const text = errorText(err);
            if (text !== null) error.textContent = text;
          }
        });
      },
    },
    h('h2', {}, title),
    intro ? h('p', {}, intro) : null,
    h('div', { class: 'fields' }, fields),
    error,
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn compact', type: 'button', onclick: cancel }, t('common.cancel')),
      go));
    dialogClose(form, cancel);
    return openDialog(form, onClose);
  }

  // A name to choose (a computer's, a device's): `save(name)` runs for a new one and says
  // whether it was saved.
  function nameDialog(title, label, current, save, { maxLength = 40 } = {}) {
    const input = h('input', { class: 'input', value: current, maxlength: maxLength, 'aria-label': label });
    formDialog(title, null, [h('label', { class: 'field-label' }, t('common.name'), input)], t('common.save'), async () => {
      const name = input.value.trim();
      if (!name) throw shownError('common.nameEmpty');
      if (name !== current && !(await save(name))) throw shownError('err.notSaved');
      return null;
    });
    input.select();
  }

  return { closeDialogs, dialogOpen, onDialogClosed, dialog, gotIt, formDialog, nameDialog };
}
