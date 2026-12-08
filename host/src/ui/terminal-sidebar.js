import { h, iconButton, svg, ICONS } from './js/dom.js';
import { agoText } from './js/i18n.js';
import { Control } from './js/proto.js';
import { closeDropdown, dropdown } from './js/views/menu.js';
import { placeTip } from './js/views/tip.js';
import { showDialog } from './js/confirmation.js';
import { dragDivider } from './terminal-layout.js';
import { inlineRename } from './terminal-title.js';
import { groupActions, groupCounts, groupHeader, groupHeaderName, groupMark, groupSections, groupToggle, keyedViews, setAttr, setText, syncChildren, terminalProgressMark, terminalRowContent, terminalRowDetails } from '../../../web/static/js/terminal-groups.js';

const DEFAULT_WIDTH = 240;
const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const statusLabels = new Map([
  ['working', 'terminal.groupStatus.working'],
  ['waiting', 'terminal.groupStatus.waiting'],
  ['done', 'terminal.groupStatus.done'],
  ['idle', 'terminal.groupStatus.idle'],
]);
const menuOptions = { floating: 'top-layer', className: 'host-menu', align: 'start', compact: true };
const glyph = (paths, size = 16) =>
  `<svg viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const sidebarIcon = glyph('<rect x="1.8" y="3" width="14.4" height="12" rx="2.2"/><path d="M7.1 3v12"/><path class="sidebar-arrow" d="m11 6.6 2.4 2.4-2.4 2.4"/>', 18);
const sidebarViewIcon = glyph('<circle cx="3.3" cy="4.2" r=".85"/><circle cx="3.3" cy="8" r=".85"/><circle cx="3.3" cy="11.8" r=".85"/><path d="M7 4.2h6m-6 3.8h6m-6 3.8h6"/>');
const groupDisclosure = glyph('<circle cx="6" cy="6" r="1.85"/><line x1="7.85" y1="6" x2="11" y2="6"/>', 12);
const groupIcon = glyph('<path d="M1.8 4.9a1.2 1.2 0 0 1 1.2-1.2h3l1.6 1.6h5.4a1.2 1.2 0 0 1 1.2 1.2V11a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2Z"/>');
const newTerminalIcon = glyph('<path d="M14.3 7.2V4.8a1.5 1.5 0 0 0-1.5-1.5H3.2a1.5 1.5 0 0 0-1.5 1.5v6.4a1.5 1.5 0 0 0 1.5 1.5h4.2m-2.9-6.5L6.5 8l-2 1.8m7.2-1.4v5.4M9 11h5.4"/>');
const defaultTerminal = `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
  <rect x=".5" y=".5" width="27" height="27" rx="5.8" fill="#21272e" stroke="#181d23"/>
  <path d="M1 5.95A4.95 4.95 0 0 1 5.95 1h16.1A4.95 4.95 0 0 1 27 5.95V8H1Z" fill="#343e49"/>
  <path d="M6.2 4.65h2.6" stroke="#a1adb8" stroke-linecap="round"/>
  <path d="m7.5 12 3.35 3.25L7.5 18.5" stroke="#f7f9fc" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M13.75 18.5h5.7" stroke="#a7c4ef" stroke-width="1.65" stroke-linecap="round"/>
</svg>`;
const programIcons = new Map([
  ['claude-code', './terminal-icons/claude-code.svg'], ['codex', './terminal-icons/codex.png'],
]);
const badgeIcons = {
  '': glyph('<path d="M3.3 8h9.4" stroke-width="2.25"/>'),
  warn: glyph('<path d="M8 3.55v5" stroke-width="2.5"/><circle cx="8" cy="12" r="1.2" fill="currentColor" stroke="none"/>'),
  ok: glyph('<path d="m3.5 8 2.8 2.85 5.95-5.75" stroke-width="2.15"/>'),
  accent: glyph('<circle cx="8" cy="8" r="3" fill="currentColor" stroke="none"/>'),
};

function statusOf(row) {
  if (row.alert) return 'waiting';
  const status = row.wire.status?.state;
  return statusLabels.has(status) ? status : 'idle';
}

function elapsedOutput(t, unix, now) {
  const minutes = Math.max(0, Math.floor((now - unix) / 60));
  if (!minutes) return t('time.now');
  if (minutes < 60) return t('terminal.sidebar_minutes', { minutes });
  return t('terminal.sidebar_hours_minutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export function terminalAppIcon() {
  const badge = h('span', { class: 'sidebar-badge' });
  const el = h('span', { class: 'sidebar-app-icon', 'aria-hidden': 'true' }, svg(defaultTerminal), badge);
  let image;
  return { el, update(program, tone) {
    const source = programIcons.get(program);
    if (image !== source) {
      image = source;
      el.firstElementChild.replaceWith(image ? h('img', { src: image, alt: '' }) : svg(defaultTerminal));
    }
    if (badge.dataset.tone !== tone) {
      badge.dataset.tone = tone;
      badge.replaceChildren(tone === 'working' ? terminalProgressMark(h, tone) : svg(badgeIcons[tone]));
    }
  } };
}

function terminalSummaryCard(t) {
  const icon = terminalAppIcon();
  const content = terminalRowContent(h, t);
  const el = h('div', { class: 'terminal-summary terminal-summary-card' }, icon.el, content.el);
  return { el, update({ row, options }) {
    icon.update(row.wire.program, row.tone);
    content.update(row, { ...options, titleTarget: null });
  } };
}

export function terminalSidebar({ $, t, lang, send, nextLink, hitRegions, holdPaneWidth, ask, save, preferences, onViewChange, defaultShell, focusedId, visibleIds, lastShown, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, editing;
  let minimumPaneWidth = 0, dragWidth, startX, startWidth;
  const sidebar = $('group-sidebar');
  const divider = $('group-sidebar-divider');
  const scrollBox = $('group-sidebar-scroll');
  const viewport = scrollBox.parentElement;
  const sidebarList = $('group-sidebar-list');
  const sidebarAdd = $('group-sidebar-add');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let widthMotion, controlMotions = [];
  const toggle = iconButton(sidebarIcon, {
    size: 'compact',
    id: 'group-toggle', class: 'terminal-group-toggle', 'aria-controls': sidebarList.id,
    onclick: toggleSidebar,
  });
  const createLabel = h('span', { class: 'name' });
  const createFolder = svg(groupIcon);
  const createPlus = svg(ICONS.plus);
  createFolder.classList.add('group-create-folder');
  createPlus.classList.add('group-create-plus');
  const create = h('button', {
    id: 'group-create', type: 'button', class: 'btn group-sidebar-create', 'aria-haspopup': 'dialog',
    onclick: () => {
      closeDropdown();
      sidebarActions().create();
    },
  }, createFolder, createPlus, createLabel);
  sidebarAdd.append(create);
  const mode = iconButton(sidebarViewIcon, {
    size: 'compact', id: 'group-view-mode', 'aria-controls': sidebarList.id,
    onclick: () => setMode(preferences().groupSidebarMode === 'status' ? 'groups' : 'status'),
  });
  sidebar.querySelector('.group-sidebar-footer').append(mode, toggle);
  const ungroupedList = h('div', { class: 'group-sidebar-ungrouped' });
  const rowViews = keyedViews(createRow);
  const groupViews = keyedViews(createGroup);
  const statusViews = keyedViews(createStatusSection);
  let groupNodes;
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const tipContent = terminalSummaryCard(t);
  const chipTip = h('div', { id: 'group-chip-tip', class: 'tip-surface terminal-preview', role: 'tooltip', hidden: true },
    tipContent.el);
  const dropNote = h('div', { id: 'group-drop-note', class: 'tip-surface group-sidebar-tip', role: 'status', hidden: true });
  document.body.append(chipTip, dropNote);
  let dropSurface;
  const chips = new Map();
  let hoveredChip, tipView;
  const maximumWidth = () => Math.min(MAX_WIDTH, sidebar.parentElement.clientWidth - minimumPaneWidth);
  // Keep enough room for a terminal when even the smallest expanded sidebar would crowd it.
  const canExpand = () => maximumWidth() >= MIN_WIDTH;
  const isExpanded = () => canExpand() && (preferences()?.groupsExpanded ?? (innerWidth >= 900));
  const clampWidth = (width) => Math.max(MIN_WIDTH, Math.min(maximumWidth(), width));

  function updateWidth() {
    toggle.disabled = !canExpand();
    if (isExpanded()) {
      const width = clampWidth(dragWidth ?? preferences()?.groupSidebarWidth ?? DEFAULT_WIDTH);
      sidebar.style.setProperty('--group-sidebar-width', `${width}px`);
    }
  }

  function saveWidth(width) {
    const prefs = preferences();
    if (prefs.groupSidebarWidth !== width) {
      prefs.groupSidebarWidth = width;
      save();
    }
    updateWidth();
  }

  dragDivider(divider, {
    start(event) {
      finishWidthMotion();
      startX = event.clientX;
      startWidth = sidebar.getBoundingClientRect().width;
    },
    move(event) {
      if (!sidebar.hidden && isExpanded()) {
        dragWidth = clampWidth(startWidth + event.clientX - startX);
        updateWidth();
      }
      return dragWidth;
    },
    finish(width) {
      dragWidth = undefined;
      if (!sidebar.hidden && isExpanded() && width !== startWidth) saveWidth(width);
      else updateWidth();
    },
  });
  divider.ondblclick = () => saveWidth(null);

  function editDirectory(group, run) {
    closeDropdown();
    directoryField.value = group.directory ?? '';
    $('group-directory-clear').onclick = () => { directoryDialog.close(); run(''); };
    $('group-directory-form').onsubmit = (event) => {
      event.preventDefault();
      directoryDialog.close();
      run(directoryField.value.trim());
    };
    showDialog(directoryDialog);
    directoryField.select();
    hitRegions();
  }

  $('group-directory-cancel').onclick = () => directoryDialog.close();
  directoryDialog.addEventListener('close', () => hitRegions());

  function editGroup(change) {
    if (!rows || groupRequest) return;
    const id = nextLink();
    groupRequest = id;
    groupFailed = false;
    renderSidebar();
    send({ cmd: 'control', id, request: { t: Control.TERMINAL_GROUP, seq: id, op: change } });
  }

  function finishGroupRequest(failed) {
    groupRequest = undefined;
    groupFailed = failed;
    renderSidebar();
  }

  function editName(group, color, run, terminal) {
    const name = group ? groupNodes?.get(group.id)?.label : groupHeaderName(h, 'group-sidebar-name');
    if (!name) return;
    if (!group) name.update({ kind: 'custom', name: '', color });
    const draft = group ? null : h('div', {
      class: 'group-sidebar-card group-sidebar-header group-sidebar-draft-popup', popover: 'auto',
      role: 'dialog', 'aria-label': t('terminal.groupCreate'),
    }, name.el);
    const anchor = terminal === undefined ? create : sidebarList.querySelector(`[data-group-terminal="${terminal}"]`) ?? mode;
    const label = name.text;
    editing?.cancel();
    const editor = inlineRename(h, label, {
      value: group?.name ?? '', maxLength: 40, name: t(group ? 'terminal.groupRename' : 'terminal.groupCreate'),
      saveOnBlur: false,
      submit(value) {
        const name = value.trim();
        if (name && name !== group?.name) run(name);
      },
      done(interactive) {
        draft?.remove();
        editing = undefined;
        if (!interactive) return;
        renderSidebar();
        if (group) {
          [...sidebarList.querySelectorAll('section')].find((section) => section.dataset.group === group.id)
            ?.querySelector('.group-sidebar-header .terminal-actions .dropdown > button')?.focus({ preventScroll: true });
        } else {
          anchor.focus({ preventScroll: true });
        }
      },
    });
    editing = { ...editor, label, draft, anchor, id: group?.id };
    renderSidebar();
    if (draft) {
      sidebar.append(draft);
      draft.addEventListener('toggle', (event) => {
        if (event.newState !== 'closed' || editing?.draft !== draft) return;
        editing.cancel();
        renderSidebar();
      });
      draft.showPopover();
      positionDraft();
    } else label.scrollIntoView({ block: 'nearest' });
    editing.field.focus({ preventScroll: true });
    editing.field.select();
  }

  function sidebarActions() {
    return groupActions({ h, t, groups, edit: editGroup, open,
      input: editName, directory: editDirectory,
      confirm: (title, label, run) => ask(title, '', label, run, true),
    });
  }

  function dropTarget(element, terminal, y) {
    if (sidebar.hidden || !isExpanded() || preferences()?.groupSidebarMode === 'status' || groupRequest || !sidebarList.contains(element)) return;
    const surface = element.closest('section[data-group], .group-sidebar-ungrouped');
    const row = rows.find(({ id }) => id === terminal);
    if (!surface || !row) return;
    const group = groups.find(({ id }) => id === surface.dataset.group);
    const header = surface.querySelector('.group-sidebar-header');
    if (group?.kind === 'workspace' && group.id !== row.workspace_group) {
      return { surface, forbidden: true, noteKey: 'terminal.groupWorkspaceDrop',
        noteAnchor: element.closest('.group-sidebar-row') ?? header };
    }

    const membership = { terminal, group: group?.id ?? 'other' };
    if (header?.contains(element)) return { surface, membership };

    const list = group ? groupNodes.get(group.id).members : surface;
    const members = Array.from(list.children, (el) => ({
      el, id: Number(el.firstElementChild.dataset.groupTerminal), box: el.getBoundingClientRect(),
    })).filter(({ id }) => id !== terminal);
    if (!members.length) return { surface, membership };

    // Both halves of a row and any gap between rows refer to the same insertion boundaries.
    const next = members.find(({ box }) => y < (box.top + box.bottom) / 2);
    const anchor = next ?? members.at(-1);
    const edge = next ? anchor.box.top : anchor.box.bottom;
    const { left, width } = anchor.el.querySelector('.terminal-row-content').getBoundingClientRect();
    const viewport = scrollBox.getBoundingClientRect();
    const top = Math.max(viewport.top, Math.min(edge - 1, viewport.bottom - 2));
    return { surface, membership: { ...membership, before: next?.id },
      rect: new DOMRect(left, top, width, 2), insertion: true };
  }

  function showDrop({ surface, forbidden, noteAnchor, noteKey } = {}) {
    if (dropSurface !== surface) {
      dropSurface?.removeAttribute('data-group-drop');
      dropSurface = surface;
    }
    if (surface) setAttr(surface, 'data-group-drop', forbidden ? 'forbidden' : 'allowed');
    dropNote.hidden = !noteAnchor;
    if (noteAnchor) {
      setText(dropNote, t(noteKey));
      const row = noteAnchor.getBoundingClientRect();
      const card = surface?.getBoundingClientRect();
      const bounds = card ? new DOMRect(card.left, row.top, card.width, row.height) : row;
      placeTip({ getBoundingClientRect: () => bounds }, dropNote, window.visualViewport, 'right');
    }
  }

  function dropGroup({ group, terminal, before }) {
    sidebarActions().assign(group, { terminal, before });
  }

  function withMenu(surface, key, items, add = null) {
    const button = iconButton(ICONS.more, { size: 'compact' });
    const anchored = dropdown(key, button, items, menuOptions);
    const point = dropdown(key, null, items, menuOptions);
    const actions = h('div', { class: 'terminal-actions' }, add, anchored.el);
    surface.append(actions, point.el);
    surface.addEventListener('contextmenu', (event) => {
      if (actions.hidden || event.target.closest('.menu, input')) return;
      event.preventDefault();
      point.open({ x: event.clientX, y: event.clientY });
    });
    return {
      setName(name) {
        const label = t('terminal.groupMenu', { name });
        setAttr(button, 'aria-label', label);
        setAttr(button, 'title', label);
      },
      setVisible(visible) {
        if (!visible) { anchored.close(); point.close(); }
        setAttr(actions, 'hidden', visible ? null : '');
      },
    };
  }

  function positionChipTip() {
    if (!tipView) return;
    const { top, bottom } = tipView.button.getBoundingClientRect();
    const bounds = scrollBox.getBoundingClientRect();
    chipTip.hidden = top >= bounds.bottom || bottom <= bounds.top;
    if (!chipTip.hidden) placeTip(tipView.button, chipTip, window.visualViewport, 'right');
  }

  function updateScrollEdges() {
    viewport.toggleAttribute('data-above', scrollBox.scrollTop > 1);
    viewport.toggleAttribute('data-below', scrollBox.scrollHeight - scrollBox.clientHeight - scrollBox.scrollTop > 1);
    positionChipTip();
    positionDraft();
  }

  function positionDraft() {
    if (!editing?.draft?.matches(':popover-open')) return;
    if (!editing.anchor.isConnected) {
      editing.cancel();
      mode.focus({ preventScroll: true });
      return;
    }
    placeTip(editing.anchor, editing.draft, window.visualViewport, 'right');
  }

  function updateChipTip() {
    const view = chips.get(hoveredChip) ?? chips.get(document.activeElement?.dataset.groupTerminal);
    if (view !== tipView) {
      tipView?.button.removeAttribute('aria-describedby');
      tipView = view;
      chipTip.hidden = !view;
      view?.button.setAttribute('aria-describedby', chipTip.id);
    }
    if (!view) return;
    tipContent.update(summary(view.row, view.group));
    positionChipTip();
  }

  function followChipPointer(event) {
    if (event.pointerType !== 'mouse') return;
    hoveredChip = event.target.closest('.group-sidebar-chip')?.dataset.groupTerminal;
    updateChipTip();
  }

  sidebarList.addEventListener('pointerover', followChipPointer);
  sidebarList.addEventListener('pointermove', followChipPointer);
  sidebarList.addEventListener('pointerleave', () => { hoveredChip = undefined; updateChipTip(); });
  sidebarList.addEventListener('focusin', updateChipTip);
  sidebarList.addEventListener('focusout', () => queueMicrotask(updateChipTip));
  scrollBox.addEventListener('scroll', updateScrollEdges, { passive: true });
  const scrollSize = new ResizeObserver(updateScrollEdges);
  scrollSize.observe(scrollBox);
  scrollSize.observe(sidebarList);
  window.visualViewport?.addEventListener('resize', positionChipTip);
  window.visualViewport?.addEventListener('scroll', positionChipTip);

  function createRow(id, beforeSelect) {
    const icon = terminalAppIcon();
    const content = terminalRowContent(h, t);
    const preview = !!beforeSelect;
    const button = h('button', { type: 'button', 'data-group-terminal': id,
      onclick: () => { beforeSelect?.(); select(view.row.wire); },
      onpointerdown: preview ? null : (event) => drag(event, id) });
    const el = h('div', { class: 'group-sidebar-row', role: preview ? 'listitem' : null }, button);
    const menu = preview ? null : withMenu(el, 'sidebar-row:' + id, (...args) => sidebarActions().row(view.row, view.group)(...args));
    const view = { el, button, icon, content, menu };
    return view;
  }

  function updateRow(view, row, group, { expanded, selected, visible }) {
    view.row = row;
    view.group = group;
    setAttr(view.el, 'data-visible', visible.has(row.id) ? '' : null);
    setAttr(view.button, 'class', 'btn text compact ' + (expanded ? 'group-sidebar-terminal terminal-summary' : 'group-sidebar-chip'));
    setAttr(view.button, 'aria-current', selected === row.id ? 'true' : null);
    setAttr(view.button, 'data-keyboard-focus', '');
    setAttr(view.button, 'aria-label', expanded ? null : t('terminal.sidebar_terminal', {
      terminal: row.name || row.heading, state: row.state,
    }));
    view.menu?.setVisible(expanded);
    view.icon.update(row.wire.program, row.tone);
    if (expanded) {
      const { row: details, options } = summary(row, group);
      view.content.update(details, { ...options, titleTarget: view.menu ? view.button : null });
      view.menu?.setName(row.heading);
      syncChildren(view.button, [view.icon.el, view.content.el]);
    } else {
      setAttr(view.button, 'title', null);
      chips.set(String(row.id), view);
      syncChildren(view.button, [view.icon.el]);
    }
  }

  function summary(row, group) {
    const activity = preferences()?.groupSidebarMode === 'status';
    const name = row.name || row.title || row.wire.status?.plugin || row.shell;
    const title = row.notice || row.bell || [row.title, row.wire.cwd].find((value) => value && value !== name);
    const state = statusOf(row);
    const statusKey = state === 'idle' && row.tone === 'accent' ? 'terminal.groupStatus.unseen' : statusLabels.get(state);
    return {
      row: { ...row, name, title },
      options: { showMark: false, nameFirst: true, shellOnDetail: true, showShell: !title || row.shell !== defaultShell(),
        statusLabel: activity ? (group?.name || t('terminal.groupUngrouped')) : t(statusKey),
        timeLabel: row.elapsed },
    };
  }

  function describeRows(list) {
    const ago = (time) => agoText(time, { seen: false, language: lang(), now: t('time.now') });
    const now = Date.now() / 1000;
    return list.map((row) => ({
      id: row.id, number: '#' + row.id, group: row.group,
      elapsed: row.last_output ? elapsedOutput(t, row.last_output, now) : undefined,
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown(row.id) }), wire: row,
    }));
  }

  function rowState(expanded) {
    return { expanded, selected: focusedId(), visible: new Set(visibleIds()) };
  }

  function setMode(view) {
    const prefs = preferences();
    if (prefs.groupSidebarMode === view) return;
    closeDropdown();
    editing?.cancel();
    prefs.groupSidebarMode = view;
    renderSidebar();
    onViewChange();
    save();
  }

  function createGroup(id) {
    const members = h('div');
    const body = h('div', { id: 'group-sidebar-section-' + id, class: 'group-sidebar-body' }, members);
    const control = groupToggle(iconButton, groupDisclosure, { bodyId: body.id, toggle: () => {
      const prefs = preferences();
      prefs.expandedGroups = body.inert ? [...prefs.expandedGroups, id] : prefs.expandedGroups.filter((groupId) => groupId !== id);
      renderSidebar();
      save();
    } });
    const label = groupHeaderName(h, 'group-sidebar-name');
    label.el.prepend(svg(groupIcon));
    const counts = groupCounts(h, t);
    const header = groupHeader(h, 'group-sidebar-header', control, label.el, counts.el);
    const el = h('section', { class: 'group-sidebar-card', 'data-group': id }, header, body);
    const add = iconButton(newTerminalIcon, { size: 'compact' });
    add.onclick = () => sidebarActions().open(id);
    const menu = withMenu(header, 'sidebar-group:' + id, (...args) => sidebarActions().section(view.group)(...args), add);
    const view = { el, header, body, members, label, control, counts, menu, add };
    return view;
  }

  function updateGroup(view, { group, rows, alerts }, expanded, open) {
    view.group = group;
    const custom = group.kind === 'custom';
    const renaming = editing?.label === view.label.text;
    view.el.classList.toggle('terminal-group-mark', custom);
    setAttr(view.el, 'data-color', group.color);
    setAttr(view.header, 'hidden', expanded ? null : '');
    setAttr(view.header, 'aria-current', !open && rows.some(({ id }) => id === focusedId()) ? 'true' : null);
    setAttr(view.control, 'aria-label', group.name);
    setAttr(view.control, 'aria-expanded', open);
    setAttr(view.body, 'inert', expanded && !open ? '' : null);
    view.label.update(group, { title: group.directory ?? group.name, editing: renaming });
    view.counts.update(rows, alerts);
    setAttr(view.counts.el, 'hidden', renaming ? '' : null);
    view.menu.setVisible(expanded && !renaming);
    view.menu.setName(group.name);
    setAttr(view.add, 'title', t('terminal.groupNewTerminal'));
    setAttr(view.add, 'aria-label', t('terminal.groupNewTerminal'));
  }

  function createStatusSection(state) {
    const label = h('h3', { class: 'group-sidebar-status-title' });
    const members = h('div', { class: 'group-sidebar-status-rows' });
    return { label, members, el: h('section', { 'data-status': state }, label, members) };
  }

  function arrangeStatuses(rows, showRows) {
    const buckets = new Map(Array.from(statusLabels.keys(), (state) => [state, []]));
    const byId = new Map(groups.filter((group) => group.kind !== 'other').map((group) => [group.id, group]));
    for (const row of rows) buckets.get(statusOf(row)).push(row);
    const sections = statusViews(Array.from(buckets.keys()).filter((state) => buckets.get(state).length));
    for (const [state, view] of sections) {
      const label = t(statusLabels.get(state));
      setText(view.label, label);
      setAttr(view.el, 'aria-label', label);
      showRows(view.members, buckets.get(state), (row) => byId.get(row.group));
    }
    return Array.from(sections.values(), ({ el }) => el);
  }

  function arrangeGroups(presented, expanded, expandedGroups, showRows) {
    const { ungrouped, sections: allSections } = groupSections(groups, presented);
    const sections = expanded ? allSections : allSections.filter(({ rows }) => rows.length);
    groupNodes = groupViews(sections.map(({ group }) => group.id));
    showRows(ungroupedList, ungrouped, () => undefined);
    for (const section of sections) {
      const view = groupNodes.get(section.group.id);
      updateGroup(view, section, expanded, expandedGroups.includes(section.group.id));
      showRows(view.members, section.rows, () => section.group);
    }
    return [ungroupedList, ...Array.from(groupNodes.values(), ({ el }) => el)];
  }

  function stopControlMotions() {
    for (const motion of controlMotions) motion.cancel();
    controlMotions = [];
  }

  function finishWidthMotion() {
    const motion = widthMotion;
    widthMotion = undefined;
    motion?.cancel();
    stopControlMotions();
    holdPaneWidth(false);
  }

  function toggleSidebar() {
    if (sidebar.hidden || !canExpand()) return;
    const start = getComputedStyle(sidebar).flexBasis;
    if (!reducedMotion.matches) holdPaneWidth(true);
    widthMotion?.cancel();
    stopControlMotions();
    const prefs = preferences();
    prefs.groupsExpanded = !isExpanded();
    renderSidebar();
    if (!reducedMotion.matches) {
      const end = getComputedStyle(sidebar).flexBasis;
      const timing = { duration: 240, easing: 'cubic-bezier(.2, .7, .25, 1)' };
      const motion = widthMotion = sidebar.animate({ flexBasis: [start, end] }, timing);
      const controls = sidebarAdd.hidden ? [mode, toggle] : [create, mode, toggle];
      controlMotions = controls.map((button) => button.animate({ opacity: [1, .35, 1] }, timing));
      const finish = () => { if (widthMotion === motion) finishWidthMotion(); };
      motion.finished.then(finish, finish);
    } else finishWidthMotion();
    save();
  }

  function renderSidebar() {
    const prefs = preferences();
    const wasVisible = !sidebar.hidden;
    sidebar.hidden = !rows || !groups || !prefs;
    const expanded = isExpanded();
    if (sidebar.hidden || (!expanded && !editing?.draft) || (editing?.id && !groups.some(({ id }) => id === editing.id))) editing?.cancel();
    chips.clear();
    if (expanded || sidebar.hidden) hoveredChip = undefined;
    if (sidebar.hidden) {
      finishWidthMotion();
      if (wasVisible) closeDropdown();
      updateChipTip();
      return;
    }
    sidebar.classList.toggle('sidebar-compact', !expanded);
    const activity = prefs.groupSidebarMode === 'status';
    setAttr(sidebar, 'data-view', prefs.groupSidebarMode);
    sidebarAdd.hidden = activity;
    updateWidth();
    setAttr(toggle, 'aria-expanded', expanded);
    const toggleLabel = t(expanded ? 'terminal.collapse_groups' : 'terminal.expand_groups');
    setAttr(toggle, 'aria-label', toggleLabel);
    setAttr(toggle, 'title', toggleLabel);
    const modeLabel = t(activity ? 'terminal.statusView' : 'terminal.groupView');
    setAttr(mode, 'aria-pressed', activity);
    setAttr(mode, 'aria-label', modeLabel);
    setAttr(mode, 'title', modeLabel);
    create.disabled = !!groupRequest;
    setText(createLabel, t('terminal.groupCreate'));
    setAttr(create, 'aria-label', t('terminal.groupCreate'));
    $('group-warning').hidden = !groupFailed;
    setText($('group-warning'), groupFailed ? t('terminal.groupFailed') : '');
    const presented = describeRows(rows);
    const nodes = rowViews(presented.map(({ id }) => id));
    const state = rowState(expanded);
    const showRows = (parent, members, groupFor) => syncChildren(parent, members.map((row) => {
      const view = nodes.get(row.id);
      updateRow(view, row, groupFor(row), state);
      return view.el;
    }));
    const sections = activity ? arrangeStatuses(presented, showRows) : arrangeGroups(presented, expanded, prefs.expandedGroups, showRows);
    syncChildren(sidebarList, sections);
    updateChipTip();
    updateScrollEdges();
  }

  document.fonts.addEventListener('loadingdone', () => {
    if (!sidebar.hidden) renderSidebar();
  });
  window.addEventListener('resize', () => {
    if (sidebar.hidden) return;
    finishWidthMotion();
    if (sidebar.classList.contains('sidebar-compact') === isExpanded()) renderSidebar();
    else { updateWidth(); positionChipTip(); }
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) finishWidthMotion();
  });

  return {
    get dialogOpen() { return directoryDialog.open; },
    get pendingControlId() { return groupRequest; },
    setMinimumPaneWidth(width = 0) { minimumPaneWidth = width; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
    setMode,
    previewRows(list) {
      const state = rowState(true);
      return describeRows(list).map((row) => ({ row, state, group: groups?.find((group) => group.id === row.group && group.kind !== 'other') }));
    },
    previewItem(id, beforeSelect) {
      const view = createRow(id, beforeSelect);
      return { el: view.el, update: ({ row, group, state }) => updateRow(view, row, group, state) };
    },
    toggle: toggleSidebar,
    dropTarget,
    showDrop,
    dropGroup,
    heading(label, id) {
      const group = groups?.find((group) => group.id === id && group.kind !== 'other');
      label.hidden = !group;
      if (group) {
        label.replaceChildren(groupMark(h, group.color), h('bdi', {}, group.name));
        label.title = group.directory ?? group.name;
      }
    },
    controlReply(id, reply) {
      if (id !== groupRequest) return;
      const saved = reply?.t === Control.TERMINAL_GROUP_RESULT && reply.seq === id && reply.ok;
      finishGroupRequest(!saved);
    },
  };
}
