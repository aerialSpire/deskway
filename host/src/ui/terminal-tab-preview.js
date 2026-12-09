import { h } from './js/dom.js';
import { placeTip } from './js/views/tip.js';
import { keyedViews, setText, syncChildren } from '../../../web/static/js/terminal-groups.js';

const hoverDelay = 280;
const anchorSelector = '#tabs > [data-tab-id], #tab-picker [data-preview-tab]';

// The terminals of a tab, shown as the sidebar shows them while the pointer rests on the tab or on
// its entry in the tab list. Pinned, it lists the panes a zoom hides. `details(id, pinned)` gives
// { title, rows, selected } or nothing.
export function terminalTabPreview(cards, select, details) {
  const heading = h('div', { id: 'tab-preview-heading', class: 'terminal-preview-heading' });
  const list = h('div', { class: 'terminal-preview-rows', role: 'list' });
  const card = h('div', { id: 'tab-preview', class: 'tip-surface terminal-preview', role: 'dialog', 'aria-labelledby': heading.id, popover: 'manual' },
    heading, list);
  document.body.append(card);
  const views = keyedViews((id) => cards.item(id, { preview: true, onSelect: (wire) => {
    dismiss();
    select(wire);
  } }));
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
    const members = views(preview.rows.map((row) => row.id));
    for (const row of preview.rows) members.get(row.id).update(row, { expanded: true, selected: preview.selected });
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
