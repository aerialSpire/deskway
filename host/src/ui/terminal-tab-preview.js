import { h } from './js/dom.js';
import { placeTip } from './js/views/tip.js';
import { keyedViews, setText, syncChildren } from '../../../web/static/js/terminal-groups.js';
import { terminalSummaryCard } from './terminal-sidebar.js';

const hoverDelay = 280;
const anchorSelector = '#tabs > [data-tab-id], #tab-picker [data-preview-tab]';

export function terminalTabPreview(t, details) {
  const heading = h('div', { class: 'terminal-preview-heading' });
  const list = h('div', { class: 'terminal-preview-rows', role: 'list' });
  const card = h('div', { id: 'tab-preview', class: 'tip-surface terminal-preview', role: 'tooltip', popover: 'manual' },
    heading, list);
  document.body.append(card);
  const views = keyedViews(() => {
    const view = terminalSummaryCard(t);
    view.el.setAttribute('role', 'listitem');
    return view;
  });
  let anchor, id, fromMenu, timer;

  function dismiss() {
    clearTimeout(timer);
    anchor?.removeAttribute('aria-describedby');
    anchor = undefined;
    if (card.matches(':popover-open')) card.hidePopover();
  }

  function refresh() {
    if (!anchor) return;
    if (!anchor.isConnected && fromMenu) {
      anchor = document.querySelector(`#tab-picker [data-preview-tab="${id}"]`);
    }
    if (!anchor?.getClientRects().length) { dismiss(); return; }
    if (!card.matches(':popover-open')) return;
    const preview = details(id);
    if (!preview) { dismiss(); return; }
    setText(heading, preview.title);
    const members = views(preview.rows.map(({ row }) => row.id));
    for (const item of preview.rows) members.get(item.row.id).update(item);
    syncChildren(list, Array.from(members.values(), ({ el }) => el));
    anchor.setAttribute('aria-describedby', card.id);
    placeTip(anchor, card, window.visualViewport, fromMenu ? 'right' : 'below');
  }

  function follow(target) {
    if (card.contains(target)) return;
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
    timer = setTimeout(() => {
      if (!anchor?.getClientRects().length) { dismiss(); return; }
      // Keep pointer interaction with the preview inside the dropdown's dismissal boundary.
      const container = anchor.closest('#tab-picker') ?? document.body;
      if (card.parentElement !== container) container.append(card);
      card.showPopover();
      refresh();
      card.scrollTop = 0;
    }, hoverDelay);
  }

  const mouse = (event) => { if (event.pointerType === 'mouse') follow(event.target); };
  document.addEventListener('pointerover', mouse);
  document.addEventListener('pointermove', mouse, { passive: true });
  document.addEventListener('pointerout', (event) => { if (!event.relatedTarget) dismiss(); });
  document.addEventListener('pointerdown', (event) => { if (!card.contains(event.target)) dismiss(); }, true);
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape') dismiss(); }, true);
  window.addEventListener('blur', dismiss);
  window.addEventListener('scroll', (event) => { if (event.target !== card) dismiss(); }, { capture: true, passive: true });
  window.addEventListener('resize', refresh);
  window.visualViewport?.addEventListener('resize', refresh);
  return { refresh, dismiss };
}
