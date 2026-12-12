// What a portrait list shows: all computers or one. It narrows the list in place and opens nothing: the list is the
// landscape sidebar, and pressing one of its items opens it, as in the sidebar (docs/design.md, The frame).
import { allComputersItem, computerItem } from '../../ui/terminal/picker.js';

export const portraitMenu = { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true };

// The computer as a choice: all of them or one, each with its mark and how it is reached.
export const computerChoices = (choice, computers, current, choose) => [
  allComputersItem(choice, !current, () => choose(null)),
  ...computers.map((computer) => computerItem(choice, computer, computer.id === current, () => choose(computer.id))),
];

export function listFilter({ computers, changed }) {
  let chosen = null;
  const known = () => chosen !== null && computers().some(({ id }) => id === chosen);
  return {
    active: known,
    shows: (id) => !known() || id === chosen,
    items: (item) => computerChoices(item, computers(), known() ? chosen : null, (id) => { chosen = id; changed(); }),
  };
}
