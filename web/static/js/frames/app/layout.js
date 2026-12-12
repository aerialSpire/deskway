// The layout the whole client is in, portrait or landscape, as `data-layout` on the document: the window's shape at
// first, then the person's choice for this tab (window-title.js). Components follow the attribute, never the screen's
// orientation, so a phone switched to landscape and a narrow window switched to portrait each get the layout chosen.
// Settled on first use, when the page and its history exist.
import { terminalToolGuard } from '../../state.js';
import { windowLayout } from '../../ui/window-title.js';

const listeners = new Set();
let layout;
const settled = () => layout ??= windowLayout(document.documentElement, 'deskway.terminals.layout', {
  returning: history.state?.deskway === terminalToolGuard,
  change: (next) => { for (const listener of listeners) listener(next); },
});

export const appLayout = {
  get: () => settled().get(),
  select: (next) => settled().select(next),
  flip: () => settled().flip(),
};

export function onLayout(listener) {
  settled();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
