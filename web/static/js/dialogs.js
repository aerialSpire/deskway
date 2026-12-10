// Dialogs: one at a time, in the dialog layer over the page (or over the session in full
// screen). When one closes, whatever waits for the layer (an approval) gets its turn.
import { $dialogs, copyableCode, h, svg } from './dom.js';
import { reducedMotion } from './env.js';
import { t } from './i18n.js';
import { dialogKeys } from './confirmation.js';
import { isTextField, isTypingPlace } from './focus.js';
import { signedOut } from './net.js';
import { qrcode } from '../vendor/qrcode.mjs';

let afterClose = () => {};

// Called after a dialog is answered or cancelled.
export function onDialogClosed(fn) { afterClose = fn; }

export const dialogOpen = () => $dialogs.childElementCount > 0;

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

export function closeDialogs() {
  const overlay = $dialogs.firstElementChild;
  if (overlay?.getAnimations && !reducedMotion()) {
    overlay.style.setProperty('--dialog-leave-opacity', getComputedStyle(overlay).opacity);
    overlay.style.setProperty('--dialog-leave-offset', getComputedStyle(overlay.firstElementChild).translate);
    overlay.inert = true;
    overlay.setAttribute('aria-hidden', 'true');
    // Move the outgoing surface out of the active layer before restoring focus or opening its successor.
    $dialogs.after(overlay);
    overlay.classList.add('dialog-leaving');
    Promise.allSettled(overlay.getAnimations().map(({ finished }) => finished)).then(() => overlay.remove());
  }
  $dialogs.replaceChildren();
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
    dialogObserver.observe($dialogs, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  }
  surface.tabIndex = -1;
  const overlay = h('div', { class: 'overlay' }, surface);
  $dialogs.replaceChildren(overlay);
  dialogSurface = surface;
  replaceDialogCleanup(onClose);
  surface.addEventListener('focusout', () => queueMicrotask(keepDialogFocus));
  document.addEventListener('focusin', keepDialogFocus);
  const field = [...surface.querySelectorAll('input, textarea')]
    .find((el) => isTextField(el) && !el.matches(':disabled') && el.getClientRects().length);
  (field ?? surface).focus({ preventScroll: true });
  return overlay;
}

// `text` is a string or an element; each action is { label, primary, danger, disabled, run }.
export function dialog(title, text, actions) {
  const buttons = actions.filter(Boolean).map((a) => h('button', {
    class: ['btn compact', a.primary && 'primary', a.danger && 'danger'].filter(Boolean).join(' '),
    disabled: a.disabled,
    onclick: () => { closeDialogs(); if (a.run) a.run(); afterClose(); },
  }, a.label));
  const surface = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h2', {}, title),
    typeof text === 'string' ? h('p', {}, text) : text,
    buttons.length ? h('div', { class: 'dialog-actions' }, buttons) : null);
  dialogKeys(surface, { enter: null, escape: null });
  return openDialog(surface);
}

// A dialog that only tells something, closed with “OK”; `primary` makes that the main
// button, `also` is one more action beside it.
export const gotIt = (title, text, { primary = false, also = null } = {}) =>
  dialog(title, text, [{ label: t('common.gotIt'), primary }, also]);

export async function scanOpenDialog(me) {
  const body = h('div', {}, me ? t('common.loading') : null);
  const overlay = dialog(t('scanOpen.title'), body, [{ label: t('common.close') }]);
  if (me) {
    try {
      const res = await fetch('/api/me', { cache: 'no-store' });
      if (res.ok) me = await res.json();
    } catch { /* Keep the last address when the server cannot answer. */ }
    if ($dialogs.firstElementChild !== overlay) return;
  }
  const guide = me?.local_mode && me.local_guide_url;
  const url = guide || location.origin + '/';
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  const image = svg(code.createSvgTag({ cellSize: 1, scalable: true }));
  image.setAttribute('shape-rendering', 'crispEdges');
  image.setAttribute('aria-hidden', 'true');
  body.replaceChildren(
    h('div', { class: 'qr' }, image),
    h('p', { class: 'qr-lead' }, t(guide ? 'scanOpen.localLead' : 'scanOpen.lead')),
    h('p', { class: 'qr-addr' }, copyableCode(url)));
}

// A small form in a dialog: fields, an error line, and a submit that may fail and stay open.
// `submit` returns { title, text } to show when done, a function that opens the dialog that
// follows, or nothing to just close. onClose runs on dismissal, success, and replacement.
export function formDialog(title, intro, fields, submitLabel, submit, { onClose } = {}) {
  const error = h('div', { class: 'error', role: 'alert' });
  const go = h('button', { class: 'btn primary compact', type: 'submit' }, submitLabel);
  const form = h('form', {
    class: 'dialog form', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      go.disabled = true;
      try {
        const done = await submit();
        closeDialogs();
        if (typeof done === 'function') done();
        else if (done) gotIt(done.title, done.text);
        else afterClose();
      } catch (err) {
        // Signed out: the sign-in page has taken the dialog away. Otherwise only messages
        // written for the person are shown; anything else (a network error) is said in general.
        if (signedOut(err)) return;
        error.textContent = err.shown ? err.message : t('err.noServer');
      }
      go.disabled = false;
    },
  },
  h('h2', {}, title),
  intro ? h('p', {}, intro) : null,
  h('div', { class: 'fields' }, fields),
  error,
  h('div', { class: 'dialog-actions' },
    h('button', { class: 'btn compact', type: 'button', onclick: () => { closeDialogs(); afterClose(); } }, t('common.cancel')),
    go));
  return openDialog(form, onClose);
}

// An error whose message is meant for the person, as opposed to one from the browser.
export const shownError = (key) => Object.assign(new Error(t(key)), { shown: true });

// A name to choose (a computer's, a device's): `save(name)` runs for a new one and says
// whether it was saved.
export function nameDialog(title, label, current, save, { maxLength = 40 } = {}) {
  const input = h('input', { class: 'input', value: current, maxlength: maxLength, 'aria-label': label });
  formDialog(title, null, [h('label', { class: 'field-label' }, t('common.name'), input)], t('common.save'), async () => {
    const name = input.value.trim();
    if (!name) throw shownError('common.nameEmpty');
    if (name !== current && !(await save(name))) throw shownError('err.notSaved');
    return null;
  });
  input.select();
}
