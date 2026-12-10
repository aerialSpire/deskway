import { byId as $, h } from '../dom.js';
import { t } from '../i18n.js';
import { setAttr, setText } from '../dom-update.js';
import { closeDropdown } from '../views/menu.js';
import { placeTip } from '../views/tip.js';
import { paneTab } from './layout.js';

export function dragDivider(seam, { start, move, finish }) {
  let value;
  seam.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    seam.setPointerCapture(event.pointerId);
    start?.(event);
  };
  seam.onpointermove = (event) => {
    if (seam.hasPointerCapture(event.pointerId)) value = move(event);
  };
  seam.onlostpointercapture = () => {
    const final = value;
    value = undefined;
    if (final !== undefined) finish(final);
  };
}

const PANE_HEADING_CONTROLS = '.dropdown, button, input';
export const onPaneHeading = (event) => !event.target.closest(PANE_HEADING_CONTROLS);

const DRAG_THRESHOLD = 4;

export function pointerDrag(press, { capture, horizontal, start, move, finish }) {
  const { pointerId, clientX: x, clientY: y } = press;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let active = false;

  function stop(event) {
    listeners.abort();
    if (capture.hasPointerCapture(pointerId)) capture.releasePointerCapture(pointerId);
    finish(active ? event : undefined);
  }

  window.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointerId) return;
    if (!active) {
      const dx = event.clientX - x, dy = event.clientY - y;
      if ((horizontal ? Math.abs(dx) : Math.hypot(dx, dy)) <= DRAG_THRESHOLD) return;
      // An ordinary click must still reach the control where it started.
      capture.setPointerCapture(pointerId);
      active = true;
      start();
    }
    move(event);
  }, options);
  window.addEventListener('pointerup', (event) => {
    if (event.pointerId === pointerId) stop(event);
  }, options);
  window.addEventListener('pointercancel', (event) => {
    if (event.pointerId === pointerId) stop();
  }, options);
  capture.addEventListener('lostpointercapture', (event) => {
    if (event.target === capture && event.pointerId === pointerId) stop();
  }, options);
  window.addEventListener('blur', () => stop(), options);
  return { stop };
}

export function terminalDrag({ paneArea, sidebar, dragCard, layout, describe, search, dismissPreview,
  movePane, openExisting, focusTerminal, render, hitRegions, newTabTarget, canStart }) {
  let paneDrag;
  const dropPreview = $('pane-drop-preview');
  const TAB_HOVER_MS = 300;
  const PANE_DROP_LABELS = {
    left: 'terminal.paneDropLeft', right: 'terminal.paneDropRight',
    up: 'terminal.paneDropAbove', down: 'terminal.paneDropBelow', center: 'terminal.paneDropSwap',
  };

  function startPaneDrag(event, pane) {
    if (pane.id == null || paneDrag || !canStart() || !event.isPrimary || event.button !== 0 || !onPaneHeading(event)) return;
    capturePaneDrag(event, pane, false);
  }

  function startSidebarDrag(event, id) {
    if (paneDrag || !canStart() || !event.isPrimary || event.button !== 0) return;
    capturePaneDrag(event, { id }, true);
  }

  function capturePaneDrag(event, pane, sidebar) {
    const tab = layout().selected;
    paneDrag = { pane, sidebar, tab, origin: tab,
      pointer: pointerDrag(event, { capture: paneArea, start: startDraggingPane, move: trackPaneDrag, finish: endPaneDrag }) };
    hitRegions();
  }

  function terminalDropTarget(event) {
    const { clientX, clientY } = event;
    const el = document.elementFromPoint(clientX, clientY);
    const groupTarget = sidebar.dropTarget(el, paneDrag.pane.id, clientY);
    if (groupTarget) return groupTarget;
    const tab = el?.closest('[data-tab-id]');
    if (tab) return { tab: tab.dataset.tabId };
    if (!paneDrag.sidebar && (newTabTarget?.(el) || el?.closest('#add'))) {
      const add = $('add').getBoundingClientRect();
      return { action: { type: 'move-to-new-tab' }, rect: new DOMRect(add.left - 3, add.top, 2, add.height) };
    }
    const pane = el?.closest('.pane');
    if (!pane) return {};
    const target = pane.dataset.paneId;
    const rect = pane.getBoundingClientRect();
    if (target === paneDrag.pane.id) return { rect, returnToPane: true };
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    let side;
    if (x < 1 / 3) side = 'left';
    else if (x >= 2 / 3) side = 'right';
    else if (y < 1 / 3) side = 'up';
    else if (y >= 2 / 3) side = 'down';
    const zone = side ?? 'center';
    const acrossTabs = paneDrag.sidebar ? paneTab(layout(), paneDrag.pane.id)?.id !== paneDrag.tab : paneDrag.tab !== paneDrag.origin;
    let noteKey;
    if (!side && paneDrag.sidebar) noteKey = 'terminal.paneDropSidebar';
    else if (!side && acrossTabs) noteKey = 'terminal.paneDropAcrossTabs';
    if (noteKey) return { rect, zone, forbidden: true, noteKey, noteByPointer: true };

    const action = side ? { type: acrossTabs ? 'move-to-tab' : 'move-pane', tab: paneDrag.tab, target, side }
      : { type: 'swap-panes', target };
    return { rect, zone, action, labelKey: PANE_DROP_LABELS[zone] };
  }

  function startDraggingPane() {
    paneDrag.active = true;
    closeDropdown();
    search.close();
    dismissPreview();
    document.body.classList.add('pane-dragging');
    const { id, shell } = paneDrag.pane;
    dragCard.show(describe(id, shell));
  }

  function trackPaneDrag(event) {
    paneDrag.point = { clientX: event.clientX, clientY: event.clientY };
    updatePaneDrop(paneDrag);
  }

  function updatePaneDrop(drag) {
    const target = terminalDropTarget(drag.point);
    const { action, rect, tab, forbidden, insertion, zone, labelKey, returnToPane } = target;
    dragCard.move(drag.point.clientX, drag.point.clientY);
    sidebar.showDrop(target);
    document.body.classList.toggle('pane-drop-forbidden', !!forbidden);
    if (tab !== drag.hover) {
      clearTimeout(drag.timer);
      drag.hover = tab;
      if (tab != null && tab !== drag.tab) {
        drag.timer = setTimeout(() => {
          if (!layout().tabs.some(({ id }) => id === tab)) return;
          drag.tab = tab;
          render();
        }, TAB_HOVER_MS);
      }
    }
    setAttr(dropPreview, 'data-pane-zone', zone);
    setAttr(dropPreview, 'data-drop-label', labelKey ? t(labelKey) : null);
    dropPreview.toggleAttribute('data-pane-return', !!returnToPane);
    dropPreview.hidden = !rect;
    if (rect) {
      dropPreview.classList.toggle('tab-insertion', action?.type === 'move-to-new-tab');
      dropPreview.classList.toggle('group-insertion', !!insertion);
      for (const key of ['left', 'top', 'width', 'height']) dropPreview.style[key] = rect[key] + 'px';
    }
  }

  function endPaneDrag(event) {
    const drag = paneDrag;
    if (!drag) return;
    const { action, membership } = event ? terminalDropTarget(event) : {};
    paneDrag = undefined;
    clearTimeout(drag.timer);
    dropPreview.hidden = true;
    setAttr(dropPreview, 'data-pane-zone', null);
    setAttr(dropPreview, 'data-drop-label', null);
    dropPreview.removeAttribute('data-pane-return');
    dragCard.hide();
    sidebar.showDrop();
    document.body.classList.remove('pane-dragging', 'pane-drop-forbidden');
    hitRegions();
    if (action) {
      const { id } = drag.pane;
      if (drag.sidebar && !paneTab(layout(), id)) openExisting(id);
      movePane({ ...action, id });
    }
    else {
      if (drag.tab !== layout().selected) {
        render();
        focusTerminal();
      }
      if (membership) sidebar.dropGroup(membership);
    }
  }

  $('group-sidebar-scroll').addEventListener('scroll', () => {
    if (paneDrag?.point) updatePaneDrop(paneDrag);
  });
  return {
    get current() { return paneDrag; },
    startPane: startPaneDrag, startSidebar: startSidebarDrag, end: () => paneDrag?.pointer.stop(),
  };
}

export function sidebarDrop({ source, scope, root, sidebarList, scrollBox, enabled, members, dragCard }) {
  const dropNote = h('div', { id: 'group-drop-note', class: 'tip-surface group-sidebar-tip', role: 'status', hidden: true });
  root.append(dropNote);
  let dropSurface;

  function target(element, terminal, y) {
    if (!enabled() || !sidebarList.contains(element)) return;
    const surface = element.closest('section[data-group], .group-sidebar-ungrouped');
    const row = source.rows.find(({ id }) => id === terminal);
    if (!surface || !row) return;
    const group = source.groups.find(({ id }) => id === surface.dataset.group);
    const header = surface.querySelector('.group-sidebar-header');
    if (group?.kind === 'workspace' && group.id !== row.workspace_group) {
      return { surface, forbidden: true, noteKey: 'terminal.groupWorkspaceDrop',
        noteAnchor: element.closest('.group-sidebar-row') ?? header };
    }

    if (scope && (group?.computer ?? surface.dataset.computer) !== row.computer) return;
    const membership = { terminal, group: group?.id ?? (scope ? scope.ungrouped(row.computer) : 'other') };
    if (header?.contains(element)) return { surface, membership };

    const list = group ? members(group.id) : surface;
    const candidates = Array.from(list.children, (el) => ({
      el, id: el.firstElementChild.dataset.groupTerminal, box: el.getBoundingClientRect(),
    })).filter(({ id }) => id !== terminal);
    if (!candidates.length) return { surface, membership };

    // Both halves of a row and any gap between rows refer to the same insertion boundaries.
    const next = candidates.find(({ box }) => y < (box.top + box.bottom) / 2);
    const anchor = next ?? candidates.at(-1);
    const edge = next ? anchor.box.top : anchor.box.bottom;
    const { left, width } = anchor.el.querySelector('.terminal-row-content').getBoundingClientRect();
    const viewport = scrollBox.getBoundingClientRect();
    const top = Math.max(viewport.top, Math.min(edge - 1, viewport.bottom - 2));
    return { surface, membership: { ...membership, before: next?.id },
      rect: new DOMRect(left, top, width, 2), insertion: true };
  }

  function showDrop({ surface, forbidden, noteAnchor, noteKey, noteByPointer } = {}) {
    if (dropSurface !== surface) {
      dropSurface?.removeAttribute('data-group-drop');
      dropSurface = surface;
    }
    if (surface) setAttr(surface, 'data-group-drop', forbidden ? 'forbidden' : 'allowed');
    dropNote.hidden = !noteByPointer && !noteAnchor;
    if (dropNote.hidden) return;
    setText(dropNote, t(noteKey));
    const item = dragCard.el.getBoundingClientRect();
    const place = (bounds, side) => placeTip({ getBoundingClientRect: () => bounds }, dropNote, window.visualViewport, side);
    if (!noteByPointer) {
      const row = noteAnchor.getBoundingClientRect();
      const section = surface.getBoundingClientRect();
      place(new DOMRect(section.left, row.top, section.width, row.height), 'right');
      const note = dropNote.getBoundingClientRect();
      if (note.right <= item.left || note.left >= item.right || note.bottom <= item.top || note.top >= item.bottom) return;
    }
    const gap = 4;
    place(new DOMRect(item.left, item.top - gap, item.width, item.height + 2 * gap));
  }

  return { target, show: showDrop };
}
