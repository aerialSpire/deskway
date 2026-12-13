import { toolButton } from '../../ui/tool-button.js';
// The layer: what a link, a path, a file card or an AI row opens, over the tool in use, which stays as it is. One at a
// time, and no way back through them: opening another replaces it. It shows a tool's own view on the computer's one
// link, moved here while it is open, never a second connection. Its bar: the view's icon, name and place, Go to (that
// tool, at the same place) and close. A press outside closes it, except when folding the sidebar or while its view holds a press; so does Back.
// Esc closes a view that gives Esc no other meaning. Moved by its bar, resized at its edges and corners, a double click
// on the bar fills the workspace and back; the size is remembered by kind. Portrait gives it the whole screen as a page:
// the page bar, with the way back in place of the icon and close.
//
// Public surface: workspaceLayer({ root, signal, changed }) → { open(view), close(), describe({ name, place }), layout(),
// get view, slot }. A view: { kind, icon, name, place, computer, content, goTo, closed?, holds?, escapes?, resized?, focus? }; opened, the
// keyboard is in it: its own focus(), or the layer.
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { bindTexts, t } from '../../core/i18n.js';
import { store } from '../../core/env.js';
import { setText } from '../../ui/dom-update.js';
import { barBack } from '../../ui/page-bar.js';
import { dragDivider } from '../../ui/split-divider.js';
import { belowBars } from './below-bars.js';
import { toolName } from './tools.js';
import { dragged, filled, kept, placed } from '../../models/layer-geometry.js';
import { arrived } from '../transition.js';

const EDGES = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'];
const sizeKey = (kind) => `deskway.layer.${kind}`;
// What stands outside the layer yet belongs to it: its menus, questions and tips.
const KEEP_OPEN = '.shell-notes, .menu, .dialog, [popover], .tip-card, .text-tip, .connection-panel, #group-toggle';

// `changed()` follows its opening and closing.
export function workspaceLayer({ root, signal, changed }) {
  const icon = h('span', { class: 'layer-icon', 'aria-hidden': 'true' });
  const name = h('bdi', { class: 'layer-name' }), place = h('small', { class: 'layer-place' });
  const goTo = toolButton({ icon: ICONS.goTo, class: 'layer-go', 'data-keyboard-focus': true, onclick: () => go() });
  const close = toolButton({ icon: ICONS.close, 'data-keyboard-focus': true, onclick: () => shut() });
  const back = barBack(() => shut(), { class: 'title-back layer-back' });
  const title = h('span', { class: 'layer-title' }, name, place);
  // In portrait, where the link of the computer shown stands (the workspace places its connection button).
  const slot = h('span', { class: 'connection-slot' });
  const bar = h('header', { class: 'layer-bar' }, back, icon, title, slot, goTo, close);
  const body = h('div', { class: 'layer-body' });
  const edges = EDGES.map((edge) => h('div', { class: 'layer-edge', 'data-edge': edge, 'aria-hidden': 'true' }));
  // It takes the focus itself, so a press on its bar keeps the keyboard in it.
  const el = h('section', { class: 'workspace-layer', role: 'dialog', tabindex: '-1', hidden: true }, bar, body, ...edges);
  root.append(el);
  let view, rect, unfilled, returnTo;

  const area = () => ({ top: belowBars(root), width: root.clientWidth, height: root.clientHeight - belowBars(root) });
  function draw() {
    const { top } = area();
    el.style.setProperty('--layer-x', `${rect.x}px`);
    el.style.setProperty('--layer-y', `${top + rect.y}px`);
    el.style.setProperty('--layer-width', `${rect.width}px`);
    el.style.setProperty('--layer-height', `${rect.height}px`);
  }

  // The view keeps its size while the layer is dragged, and takes the new one once at the end.
  function drag(target, handle) {
    let from, x, y;
    dragDivider(target, {
      // Its sides are seams; its corners and its bar only move.
      axis: { n: 'y', s: 'y', e: 'x', w: 'x' }[handle],
      accepts: (event) => !event.target.closest('button'),
      start(event) {
        from = rect;
        [x, y] = [event.clientX, event.clientY];
        const held = body.getBoundingClientRect();
        el.style.setProperty('--held-width', `${held.width}px`);
        el.style.setProperty('--held-height', `${held.height}px`);
        el.toggleAttribute('data-dragging', true);
      },
      move(event) {
        rect = dragged(from, handle, event.clientX - x, event.clientY - y, area());
        draw();
        return rect;
      },
      finish() {
        el.removeAttribute('data-dragging');
        unfilled = undefined;
        if (handle !== 'move') settled();
      },
    });
    target.addEventListener('lostpointercapture', () => el.removeAttribute('data-dragging'), { signal });
  }
  drag(bar, 'move');
  edges.forEach((edge) => drag(edge, edge.dataset.edge));

  function settled() {
    store.set(sizeKey(view.kind), JSON.stringify({ width: rect.width, height: rect.height }));
    view.resized?.();
  }

  bar.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) return;
    if (unfilled) [rect, unfilled] = [kept(unfilled, area()), undefined];
    else [unfilled, rect] = [rect, filled(area())];
    draw();
    view.resized?.();
  }, { signal });

  // A press outside closes it, unless what it shows holds one (a button or key held on a desktop).
  document.addEventListener('pointerdown', (event) => {
    if (!view || el.contains(event.target) || event.target.closest?.(KEEP_OPEN) || view.holds?.()) return;
    shut({ focus: false });
  }, { capture: true, signal });
  window.addEventListener('resize', () => layout(), { signal });
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && view?.escapes && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      shut();
    }
  }, { signal });

  function go() {
    const { goTo: move } = view;
    shut({ focus: false });
    move();
  }

  function shut({ focus = true } = {}) {
    if (!view) return false;
    const { closed } = view;
    view = undefined;
    el.hidden = true;
    body.replaceChildren();
    closed?.();
    if (focus && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    returnTo = undefined;
    changed?.();
    return true;
  }

  // In portrait its bar is the page bar of the other pages.
  function dress() {
    const page = root.dataset.layout === 'portrait';
    bar.classList.toggle('page-bar', page);
    title.classList.toggle('page-bar-title', page);
    title.classList.toggle('workspace-portrait-title', page);
  }

  // The window or the bars changed: the layer stays inside.
  function layout() {
    dress();
    if (!view) return;
    rect = kept(rect, area());
    draw();
  }

  function describe({ name: text = view?.name, place: where = view?.place } = {}) {
    if (!view) return;
    Object.assign(view, { name: text, place: where });
    setText(name, text ?? '');
    setText(place, where ?? '');
    el.setAttribute('aria-label', [text, where].filter(Boolean).join(', '));
  }

  return {
    get view() { return view; },
    slot,
    open(next) {
      const focus = view ? returnTo : document.activeElement;
      shut({ focus: false });
      view = next;
      returnTo = focus;
      icon.replaceChildren(svg(view.icon));
      bindTexts(bar, () => {
        if (!view) return;
        goTo.ariaLabel = goTo.dataset.tip = t('layer.goTo', { tool: toolName(view.kind) });
        close.ariaLabel = close.dataset.tip = t('common.close');
      });
      describe();
      el.dataset.kind = view.kind;
      body.replaceChildren(view.content);
      let size;
      try { size = JSON.parse(store.get(sizeKey(view.kind)) ?? 'null') ?? undefined; } catch { size = undefined; }
      rect = placed(size, area());
      unfilled = undefined;
      dress();
      draw();
      el.hidden = false;
      arrived(el);
      if (view.focus) view.focus();
      else el.focus({ preventScroll: true });
      changed?.();
    },
    close: () => shut(),
    describe,
    layout,
  };
}
