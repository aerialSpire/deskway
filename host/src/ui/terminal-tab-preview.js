import { h } from './js/dom.js';
import { draggable } from './js/session/floating.js';
import { placeTip } from './js/views/tip.js';
import { chromeIcon } from './window-buttons.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../../web/static/js/terminal-groups.js';

const hoverDelay = 280;
const anchorSelector = '#tabs > [data-tab-id], #tab-picker [data-preview-tab]';

export function terminalTabPreview(makeItem, details) {
  const heading = h('div', { id: 'tab-preview-heading', class: 'terminal-preview-heading' });
  const list = h('div', { class: 'terminal-preview-rows', role: 'list' });
  const card = h('div', { id: 'tab-preview', class: 'tip-surface terminal-preview', role: 'dialog', 'aria-labelledby': heading.id, popover: 'manual' },
    heading, list);
  document.body.append(card);
  const views = keyedViews((id) => makeItem(id, dismiss));
  let anchor, id, fromMenu, pinned, timer;

  function dismiss() {
    clearTimeout(timer);
    anchor?.removeAttribute('aria-details');
    if (pinned) anchor?.setAttribute('aria-expanded', 'false');
    anchor = undefined;
    pinned = false;
    if (card.matches(':popover-open')) card.hidePopover();
  }

  function refresh() {
    if (!anchor) return;
    if (!anchor.isConnected && fromMenu) {
      anchor = document.querySelector(`#tab-picker [data-preview-tab="${id}"]`);
    }
    if (!anchor?.getClientRects().length) { dismiss(); return; }
    if (!card.matches(':popover-open')) return;
    const preview = details(id, pinned);
    if (!preview) { dismiss(); return; }
    setText(heading, preview.title);
    const members = views(preview.rows.map(({ row }) => row.id));
    for (const item of preview.rows) members.get(item.row.id).update(item);
    syncChildren(list, Array.from(members.values(), ({ el }) => el));
    anchor.setAttribute('aria-details', card.id);
    position();
  }

  function position() {
    placeTip(anchor, card, window.visualViewport, fromMenu ? 'right' : 'below');
  }

  function follow(target) {
    if (pinned || card.contains(target)) return;
    const next = target.closest(anchorSelector);
    if (!next || target.closest('.tab-close') || document.body.classList.contains('pane-dragging')) {
      if (anchor) dismiss();
      return;
    }
    if (next === anchor) return;
    dismiss();
    anchor = next;
    fromMenu = next.hasAttribute('data-preview-tab');
    id = Number(next.dataset.previewTab ?? next.dataset.tabId);
    timer = setTimeout(open, hoverDelay);
  }

  function open() {
    if (!anchor?.getClientRects().length) { dismiss(); return; }
    // Keep pointer interaction with the preview inside the dropdown's dismissal boundary.
    const container = anchor.closest('#tab-picker') ?? document.body;
    if (card.parentElement !== container) container.append(card);
    card.showPopover();
    refresh();
    card.scrollTop = 0;
  }

  function toggleHiddenPanes(trigger, tabId) {
    if (anchor === trigger && pinned) { dismiss(); return; }
    dismiss();
    anchor = trigger;
    pinned = true;
    fromMenu = false;
    id = tabId;
    anchor.setAttribute('aria-expanded', 'true');
    open();
    if (card.matches(':popover-open')) card.querySelector('button')?.focus({ preventScroll: true });
  }

  const mouse = (event) => { if (event.pointerType === 'mouse') follow(event.target); };
  document.addEventListener('pointerover', mouse);
  document.addEventListener('pointermove', mouse, { passive: true });
  document.addEventListener('pointerout', (event) => { if (!pinned && !event.relatedTarget) dismiss(); });
  document.addEventListener('pointerdown', (event) => {
    if (!card.contains(event.target) && !(pinned && anchor?.contains(event.target))) dismiss();
  }, true);
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const trigger = pinned && !document.querySelector('dialog:modal') && anchor;
    dismiss();
    if (trigger) {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
    }
  }, true);
  window.addEventListener('blur', dismiss);
  window.addEventListener('scroll', (event) => {
    if (event.target === card) return;
    if (pinned) refresh();
    else dismiss();
  }, { capture: true, passive: true });
  window.addEventListener('resize', refresh);
  window.visualViewport?.addEventListener('resize', refresh);
  return { refresh, dismiss, toggleHiddenPanes, reposition(trigger) {
    if (trigger === anchor && card.matches(':popover-open')) position();
  } };
}

export function terminalZoomDock(area, { preview, restore, reposition }) {
  const grip = h('span', { class: 'terminal-zoom-grip', 'aria-hidden': 'true' }, chromeIcon('grip'));
  const peek = h('button', {
    class: 'btn text mini terminal-zoom-peek', type: 'button', 'data-keyboard-focus': true,
    'aria-haspopup': 'dialog', 'aria-controls': 'tab-preview', 'aria-expanded': 'false',
  });
  const reset = h('button', { class: 'btn icon mini', type: 'button', 'data-keyboard-focus': true },
    chromeIcon('restorePane'));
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
      const x = clamp(position.x, area.clientWidth - dock.offsetWidth);
      const y = clamp(position.y, area.clientHeight - dock.offsetHeight);
      dock.style.left = x + 'px';
      dock.style.top = y + 'px';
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
    update(icons, peekLabel, restoreLabel, restoreHint) {
      dock.hidden = !icons;
      if (!icons) return;
      if (!peek.firstChild?.isEqualNode(icons)) peek.replaceChildren(icons);
      setAttr(peek, 'aria-label', peekLabel);
      setAttr(peek, 'title', peekLabel);
      setAttr(reset, 'aria-label', restoreLabel);
      setAttr(reset, 'title', restoreHint);
      place();
    },
  };
}
