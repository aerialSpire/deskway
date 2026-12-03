import { closeDropdown } from './js/views/menu.js';

// The owner of the state decides when an answer closes the dialog.
export function confirmation(dialog, no, yes, answer) {
  no.addEventListener('click', () => answer(false));
  yes.addEventListener('click', () => answer(true));
  const decline = (event) => {
    event.preventDefault();
    no.click();
  };
  dialog.addEventListener('cancel', decline);
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') decline(event);
  });
  return (open) => {
    if (open && !dialog.open) {
      closeDropdown();
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  };
}
