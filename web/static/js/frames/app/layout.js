// The page keeps its initial layout until the person switches it.
import { windowLayout } from '../../ui/window-title.js';

const listeners = new Set();
let layout;
const settled = () => layout ??= windowLayout(document.documentElement, (next) => {
  for (const listener of listeners) listener(next);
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
