// Zooming a pane: the tab's focused pane fills its area while the split layout is kept. The panes it
// hides wait in a small dock that can be dragged aside, opened as a preview, or restored.
import { h, svg } from '../../../core/dom.js';
import { ICONS } from '../../controls.js';
import { reducedMotion } from '../../../core/env.js';
import { draggable } from '../../floating.js';
import { terminalIconStack } from './card.js';
import { isSplit, leaves } from './layout.js';
import { setAttr } from '../../dom-update.js';

function zoomDock(area, { preview, restore, reposition }) {
  const grip = h('span', { class: 'terminal-zoom-grip', 'aria-hidden': 'true' }, svg(ICONS.grip));
  const icons = terminalIconStack();
  const peek = h('button', {
    class: 'btn text mini terminal-zoom-peek', type: 'button', 'data-keyboard-focus': true,
    'aria-haspopup': 'dialog', 'aria-controls': 'tab-preview', 'aria-expanded': 'false',
  }, icons.el);
  const reset = h('button', { class: 'btn icon mini', type: 'button', 'data-keyboard-focus': true },
    svg(ICONS.restorePane));
  const dock = h('div', { id: 'terminal-zoom-dock', class: 'tip-surface', hidden: true }, grip, peek, reset);
  area.append(dock);
  peek.onclick = () => preview(peek);
  reset.onclick = restore;

  let position, start;
  function place() {
    if (dock.hidden) return;
    if (position) {
      const inset = 4;
      const clamp = (value, limit) => Math.max(inset, Math.min(value, limit - inset));
      dock.style.left = clamp(position.x, area.clientWidth - dock.offsetWidth) + 'px';
      dock.style.top = clamp(position.y, area.clientHeight - dock.offsetHeight) + 'px';
      dock.style.right = dock.style.bottom = 'auto';
    }
    reposition(peek);
  }
  draggable(dock, {
    ignore: (event) => !event.isPrimary || event.button !== 0 || !!event.target.closest('button'), slop: 4,
    start: () => { start = { x: dock.offsetLeft, y: dock.offsetTop }; },
    move: (dx, dy) => { position = { x: start.x + dx, y: start.y + dy }; place(); },
  });
  const size = new ResizeObserver(place);
  size.observe(area);
  size.observe(dock);

  return {
    // `entries` are the hidden panes' icons; none hides the dock.
    update(entries, { peekLabel, restoreLabel, restoreHint } = {}) {
      dock.hidden = !entries?.length;
      if (dock.hidden) return;
      icons.update(entries);
      setAttr(peek, 'aria-label', peekLabel);
      setAttr(peek, 'title', peekLabel);
      setAttr(reset, 'aria-label', restoreLabel);
      setAttr(reset, 'title', restoreHint);
      place();
    },
  };
}

function revealZoomedPane(view, start) {
  const full = view.getBoundingClientRect();
  const insets = [start.top - full.top, full.right - start.right, full.bottom - start.bottom, start.left - full.left];
  // The new layout and PTY sizes are already in place. Reveal that view without resizing it again.
  const edge = insets.map((inset) => Math.max(0, inset) + 'px').join(' ');
  // Script keyframes take resolved values: not every engine substitutes var() in them.
  const round = getComputedStyle(view).getPropertyValue('--r-card').trim();
  return [view.animate([{ clipPath: `inset(${edge} round ${round})` }, { clipPath: `inset(-8px round ${round})` }],
    { duration: 180, easing: 'ease-out' })];
}

function fadeRestoredPanes(view, previousPane) {
  // Keep the pane the user was reading visible. Only returning panes and dividers fade in,
  // at their final size, so no terminal needs to reflow during the animation.
  return [...view.querySelectorAll('.pane, .gap')]
    .filter((element) => element !== previousPane)
    .map((element) => element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' }));
}

// `paneElement(id)` gives a pane's element; the dock callbacks are those of `zoomDock`.
export function paneZoom(area, { paneElement, ...dockActions }) {
  const dock = zoomDock(area, dockActions);
  let zoomed, shown, motion = [];

  function cancel() {
    for (const animation of motion) animation.cancel();
    motion = [];
  }

  return {
    get pane() { return zoomed; },
    // The tree a tab shows: only its zoomed pane, or all of its panes.
    tree: (tab) => tab && (zoomed === tab.focus ? tab.focus : tab.tree),
    hidden: (tab) => tab && tab.focus === zoomed ? leaves(tab.tree).filter((id) => id !== zoomed) : [],
    toggle(id) { zoomed = zoomed === id ? undefined : id; },
    clear() { zoomed = undefined; },
    reset() {
      zoomed = shown = undefined;
      cancel();
      dock.update(null);
    },
    // Before the panes are drawn: a zoom ends when its pane loses focus or its tab its splits.
    // Only a change within the same tab animates.
    begin(tab, sameTab) {
      if (zoomed !== tab?.focus || !isSplit(tab)) zoomed = undefined;
      const changed = shown !== zoomed;
      if (changed || !sameTab) cancel();
      const animate = !!tab && changed && sameTab && !reducedMotion();
      return { animate, from: animate && paneElement(zoomed)?.getBoundingClientRect(), previous: shown };
    },
    finish(view, { animate, from, previous }) {
      if (view && from?.width && from.height) motion = revealZoomedPane(view, from);
      if (view && animate && zoomed === undefined) motion = fadeRestoredPanes(view, paneElement(previous));
      shown = zoomed;
    },
    showDock: dock.update,
  };
}
