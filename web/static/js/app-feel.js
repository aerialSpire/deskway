// The page behaves like an app, not a document: nothing on it is selected, dragged out, or given
// the browser's long-press menu outside editable fields and copyable text. Held presses
// (a mouse button held through the mouse panel, a key held on the on-screen keyboard, a long
// press on a computer) are the app's own, never the browser's.
//
// Focus is drawn as native apps draw it: only after the keyboard moved it. A navigation key marks
// the page (html[data-keys]); any pointer press clears the mark. design.css draws each control's
// focus under that mark, so a click or a tap never leaves a ring behind.
//
// One place for the whole page, with design.css (`user-select`, `-webkit-touch-callout`, focus):
// components do not repeat it.
//
// Public surface: installAppFeel().

const SELECTABLE = 'input, textarea, [contenteditable=""], [contenteditable="true"], .copyable-code, .terminal-selection-text, .note.problem';

// The element an event is about: a selection starts on a text node.
function elementOf(target) {
  if (!target) return null;
  return target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
}

const selectable = (target) => !!elementOf(target)?.closest(SELECTABLE);

const NAVIGATION_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

export function installAppFeel() {
  // Capturing, on the document: before any component, and whether or not it stops the event.
  for (const kind of ['selectstart', 'dragstart', 'contextmenu']) {
    document.addEventListener(kind, (e) => { if (!selectable(e.target)) e.preventDefault(); }, true);
  }
  const root = document.documentElement;
  document.addEventListener('keydown', (e) => { if (NAVIGATION_KEYS.has(e.key)) root.dataset.keys = ''; }, true);
  document.addEventListener('pointerdown', () => { delete root.dataset.keys; }, true);
}
