import { dialogKeys, showDialog } from './js/confirmation.js';
import { closeDropdown } from './js/views/menu.js';

// The owner of the state decides when an answer closes the dialog.
export function confirmation(dialog, no, yes, answer) {
  no.addEventListener('click', () => answer(false));
  yes.addEventListener('click', () => answer(true));
  const decline = () => no.click();
  dialogKeys(dialog, { enter: decline, escape: decline });
  return (open) => {
    if (open && !dialog.open) {
      closeDropdown();
      showDialog(dialog);
    }
    if (!open && dialog.open) dialog.close();
  };
}
