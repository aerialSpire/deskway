import { dialogClose, dialogKeys, showDialog } from './confirmation.js';
import { closeDropdown } from './menu.js';

// The owner of the state decides when an answer closes the dialog.
export function confirmation(dialog, no, yes, answer) {
  no.addEventListener('click', () => answer(false));
  yes.addEventListener('click', () => answer(true));
  const decline = () => no.click();
  dialogKeys(dialog, { enter: decline, escape: decline });
  dialogClose(dialog, decline);
  return (open) => {
    if (open && !dialog.open) {
      closeDropdown();
      showDialog(dialog);
    }
    if (!open && dialog.open) dialog.close();
  };
}

// A question whose answer is owned by the dialog's caller.
export function modalQuestion({ surface, title, detail, cancel, action, beforeOpen, onChange }) {
  let pending;
  const setOpen = confirmation(surface, cancel, action, (allow) => {
    const run = pending;
    pending = undefined;
    setOpen(false);
    onChange();
    if (allow) run?.();
  });
  return (heading, text, label, run, danger = false) => {
    if (surface.open) return;
    beforeOpen();
    title.textContent = heading;
    detail.textContent = text;
    action.textContent = label;
    action.classList.toggle('danger', danger);
    pending = run;
    setOpen(true);
    onChange();
  };
}
