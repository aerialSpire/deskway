import { isTextField } from './js/focus.js';

document.addEventListener('contextmenu', (event) => {
  // The emulator's helper textarea belongs to the terminal area.
  if (!isTextField(event.target) || event.target.closest('.emulator')) event.preventDefault();
}, true);
