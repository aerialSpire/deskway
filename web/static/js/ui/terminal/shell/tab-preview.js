import { h } from '../../../core/dom.js';
import { placeTip } from '../../tip.js';
import { keyedViews, setText, syncChildren } from '../../dom-update.js';

// Tabs are passed over on the way to other things, so only a rest on one asks for its preview.
const TAB_REST_MS = 1200;
const LIST_REST_MS = 280;
const anchorSelector = '#tabs > [data-tab-id], #tab-picker [data-preview-tab]';

// The terminals of a tab, shown as the sidebar shows them while the pointer rests on the tab or on
// its entry in the tab list. Pinned, it lists the panes a zoom hides. `details(id, pinned)` gives
// { title, rows, selected } or nothing.
export function terminalTabPreview(cards, select, details, { root = document.body, signal } = {}) {
  const heading = h('div', { id: 'tab-preview-heading', class: 'terminal-preview-heading' });
  const list = h('div', { class: 'terminal-preview-rows', role: 'list' });
  const card = h('div', { id: 'tab-preview', class: 'tip-surface terminal-preview', role: 'dialog', 'aria-labelledby': heading.id, popover: 'manual' },
    heading, list);
  root.append(card);
  const views = keyedViews((id) => cards.item(id, { preview: true, onSelect: (wire) => {
    dismiss();
    select(wire);
  } }));
  // While the pointer browses the strip after a preview opened, the next tab shows its own at once.
  let anchor, id, fromMenu, pinned, timer, browsing = false;

  function dismiss() {
    browsing = false;
    hide();
  }

  function hide() {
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
      anchor = document.querySelector(`#tab-picker [data-preview-tab="${CSS.escape(id)}"]`);
    }
    if (!anchor?.getClientRects().length) { dismiss(); return; }
    if (!card.matches(':popover-open')) return;
    render();
  }

  function render() {
    const preview = details(id, pinned);
    if (!preview) { dismiss(); return; }
    setText(heading, preview.title);
    const members = views(preview.rows.map((row) => row.id));
    for (const row of preview.rows) members.get(row.id).update(row, { expanded: true, selected: preview.selected });
    syncChildren(list, Array.from(members.values(), ({ el }) => el));
    anchor.setAttribute('aria-details', card.id);
    if (!card.matches(':popover-open')) card.showPopover();
    position();
  }

  function position() {
    placeTip(anchor, card, window.visualViewport, fromMenu ? 'right' : 'below');
  }

  function follow(target) {
    if (pinned || card.contains(target)) return;
    const strip = target.closest('#tabs');
    // A point menu lives inside its tab, so its items also match the tab via closest().
    if (strip?.querySelector('.point-menu:popover-open')) return dismiss();
    const dragging = document.body.matches('.pane-dragging, .tab-dragging');
    if (!strip || dragging) browsing = false;
    const next = target.closest(anchorSelector);
    if (!next || dragging || target.closest('.tab-close')) {
      if (anchor && !(browsing && target === strip)) hide();
      return;
    }
    if (next === anchor) return;
    hide();
    anchor = next;
    fromMenu = next.hasAttribute('data-preview-tab');
    id = next.dataset.previewTab ?? next.dataset.tabId;
    if (browsing) open();
    else timer = setTimeout(open, fromMenu ? LIST_REST_MS : TAB_REST_MS);
  }

  function open() {
    if (!anchor?.getClientRects().length) { dismiss(); return; }
    // Keep pointer interaction with the preview inside the dropdown's dismissal boundary.
    const container = anchor.closest('#tab-picker') ?? document.body;
    if (card.parentElement !== container) container.append(card);
    browsing = !pinned && !fromMenu;
    render();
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
  document.addEventListener('pointerover', mouse, { signal });
  document.addEventListener('pointermove', mouse, { passive: true, signal });
  document.addEventListener('pointerout', (event) => { if (!pinned && !event.relatedTarget) dismiss(); }, { signal });
  document.addEventListener('pointerdown', (event) => {
    if (!card.contains(event.target) && !(pinned && anchor?.contains(event.target))) dismiss();
  }, { capture: true, signal });
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const trigger = pinned && !document.querySelector('dialog:modal') && anchor;
    dismiss();
    if (trigger) {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
    }
  }, { capture: true, signal });
  window.addEventListener('blur', dismiss, { signal });
  window.addEventListener('scroll', (event) => {
    if (event.target === card) return;
    if (pinned) refresh();
    else dismiss();
  }, { capture: true, passive: true, signal });
  window.addEventListener('resize', refresh, { signal });
  window.visualViewport?.addEventListener('resize', refresh, { signal });
  return { refresh, dismiss, toggleHiddenPanes, reposition(trigger) {
    if (trigger === anchor && card.matches(':popover-open')) position();
  } };
}
