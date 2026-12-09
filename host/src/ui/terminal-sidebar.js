import { h, iconButton, svg } from './js/dom.js';
import { agoText } from './js/i18n.js';
import { Control } from './js/proto.js';
import { closeDropdown, dropdown } from './js/views/menu.js';
import { holdToOpen } from './js/views/hold-menu.js';
import { placeTip } from './js/views/tip.js';
import { showDialog } from './js/confirmation.js';
import { dragDivider } from './terminal-layout.js';
import { inlineRename } from './terminal-title.js';
import { chromeIcon } from './window-buttons.js';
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
const glyph = (paths) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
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

function terminalSummaryCard(t, attributes) {
  const icon = terminalAppIcon();
  const content = terminalRowContent(h, t);
  const el = h('div', { class: 'terminal-summary terminal-summary-card', hidden: true, ...attributes },
    icon.el, content.el);
  return { el, update({ row, options }) {
    icon.update(row.wire.program, row.tone);
    content.update(row, { ...options, titleTarget: null });
  } };
}

function updateGroupLabel(label, group) {
  label.hidden = !group;
  if (!group) return;
  if (!label.firstElementChild) label.append(groupMark(h, group.color), h('bdi'));
  setAttr(label.firstElementChild, 'data-color', group.color);
  setText(label.lastElementChild, group.name);
  setAttr(label, 'title', group.directory ?? group.name);
}

export function terminalSidebar({ $, t, lang, send, nextLink, hitRegions, holdPaneWidth, ask, save, preferences, onViewChange, focusedId, lastShown, describeTitle, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, editing;
  let minimumPaneWidth = 0, dragWidth, startX, startWidth;
  const sidebar = $('group-sidebar');
  const divider = $('group-sidebar-divider');
  const scrollBox = $('group-sidebar-scroll');
  const viewport = scrollBox.parentElement;
  const sidebarList = $('group-sidebar-list');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let widthMotion, controlMotions = [];
  const toggle = iconButton(chromeIcon('sidebar'), {
    size: 'compact',
    id: 'group-toggle', class: 'terminal-group-toggle', 'aria-controls': sidebarList.id, 'data-keyboard-focus': true,
    onclick: toggleSidebar,
  });
  const create = h('button', {
    type: 'button', class: 'btn text compact group-sidebar-toggle', id: 'group-create',
    'aria-haspopup': 'dialog', 'data-keyboard-focus': true,
    onclick: () => sidebarActions().create(),
  });
  const addGroupRow = h('div', { class: 'group-sidebar-heading group-sidebar-create' },
    h('div', { class: 'group-sidebar-title' }, create));
  const mode = iconButton(chromeIcon('sidebarMode'), {
    size: 'compact', id: 'group-view-mode', 'aria-controls': sidebarList.id, 'data-keyboard-focus': true,
    onclick: () => setMode(preferences().groupSidebarMode === 'status' ? 'groups' : 'status'),
  });
  const density = iconButton(chromeIcon('compactRows'), {
    size: 'compact', id: 'group-single-line', 'aria-controls': sidebarList.id, 'data-keyboard-focus': true,
    onclick: () => setSingleLine(!preferences().groupSidebarSingleLine),
  });
  const controls = [mode, density, toggle];
  sidebar.querySelector('.group-sidebar-footer').append(...controls);
  const ungroupedList = h('div', { class: 'group-sidebar-ungrouped group-sidebar-items' });
  const rowViews = keyedViews(createRow);
  const groupViews = keyedViews(createGroup);
  const statusViews = keyedViews((id) => createSection(id, 'status', 'collapsedStatuses'));
  let groupNodes;
  const nameDialog = $('group-name-dialog');
  const nameField = $('group-name-field');
  const confirmName = $('group-name-confirm');
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const tipContent = terminalSummaryCard(t, { id: 'group-chip-tip', role: 'tooltip' });
  const rowTip = tipContent.el;
  const dragContent = terminalSummaryCard(t, { id: 'pane-drag-item', 'aria-hidden': 'true' });
  const dropNote = h('div', { id: 'group-drop-note', class: 'tip-surface group-sidebar-tip', role: 'status', hidden: true });
  document.body.append(rowTip, dropNote, dragContent.el);
  let dropSurface;
  const tipRows = new Map();
  let hoveredRow, tipView;
  const maximumWidth = () => Math.min(MAX_WIDTH, sidebar.parentElement.clientWidth - minimumPaneWidth);
  // Keep enough room for a terminal when even the smallest expanded sidebar would crowd it.
  const canExpand = () => maximumWidth() >= MIN_WIDTH;
  const preferredExpanded = () => preferences()?.groupsExpanded ?? (innerWidth >= 900);
  const isExpanded = () => canExpand() && preferredExpanded();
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

  function promptGroupName(run) {
    if (nameDialog.open || groupRequest) return;
    closeDropdown();
    nameField.value = '';
    confirmName.disabled = true;
    $('group-name-form').onsubmit = (event) => {
      event.preventDefault();
      const name = nameField.value.trim();
      if (!name) return;
      nameDialog.close();
      run(name);
    };
    showDialog(nameDialog);
    hitRegions();
  }

  nameField.oninput = () => { confirmName.disabled = !nameField.value.trim(); };
  $('group-name-cancel').onclick = () => nameDialog.close();
  nameDialog.addEventListener('close', () => hitRegions());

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

  function renameGroup(group, run) {
    const view = groupNodes?.get(group.id);
    if (!view) return;
    const label = view.label.text;
    editing?.cancel();
    // The text field is a sibling of the disclosure button during a rename.
    view.control.before(view.label.el);
    const editor = inlineRename(h, label, {
      value: group.name, maxLength: 40, name: t('terminal.groupRename'),
      saveOnBlur: false,
      submit(value) {
        const name = value.trim();
        if (name && name !== group.name) run(name);
      },
      done(interactive) {
        editing = undefined;
        if (!interactive) return;
        renderSidebar();
        view.control.focus({ preventScroll: true });
      },
    });
    editing = { ...editor, id: group.id };
    renderSidebar();
    label.scrollIntoView({ block: 'nearest' });
    editor.field.focus({ preventScroll: true });
    editor.field.select();
  }

  function sidebarActions() {
    return groupActions({ h, t, groups, edit: editGroup, open, showMoveMarks: false,
      input: (group, run) => group ? renameGroup(group, run) : promptGroupName(run), directory: editDirectory,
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

  function showDrop({ surface, forbidden, noteAnchor, noteKey, noteByPointer } = {}) {
    if (dropSurface !== surface) {
      dropSurface?.removeAttribute('data-group-drop');
      dropSurface = surface;
    }
    if (surface) setAttr(surface, 'data-group-drop', forbidden ? 'forbidden' : 'allowed');
    dropNote.hidden = !noteByPointer && !noteAnchor;
    if (dropNote.hidden) return;
    setText(dropNote, t(noteKey));
    const item = dragContent.el.getBoundingClientRect();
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

  function dropGroup({ group, terminal, before }) {
    sidebarActions().assign(group, { terminal, before });
  }

  function withMenu(surface, key, items, { contextOnly = false } = {}) {
    const button = contextOnly ? null : iconButton(chromeIcon('more'), { size: 'compact' });
    const anchored = button ? dropdown(key, button, items, menuOptions) : null;
    const point = dropdown(key, null, items, { ...menuOptions, keyboard: contextOnly });
    const actions = anchored ? h('div', { class: 'terminal-actions' }, anchored.el) : null;
    if (actions) surface.append(actions);
    surface.append(point.el);
    let enabled = true;
    const allows = (event) => enabled && !event.target.closest('.menu, input, .group-sidebar-heading-actions');
    if (contextOnly) {
      holdToOpen(surface, point, { allows, touchOnly: true });
      surface.addEventListener('keydown', (event) => {
        if (!allows(event) || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
        event.preventDefault();
        const { left, bottom } = event.target.getBoundingClientRect();
        point.open({ x: left, y: bottom });
        point.el.querySelector('.menu-item:enabled')?.focus({ preventScroll: true });
      });
    } else {
      surface.addEventListener('contextmenu', (event) => {
        if (!allows(event)) return;
        event.preventDefault();
        point.open({ x: event.clientX, y: event.clientY });
      });
    }
    return {
      setName(name) {
        if (!button) return;
        const label = t('terminal.groupMenu', { name });
        setAttr(button, 'aria-label', label);
        setAttr(button, 'title', label);
      },
      setVisible(visible) {
        enabled = visible;
        if (!visible) { anchored?.close(); point.close(); }
        if (actions) actions.hidden = !visible;
      },
    };
  }

  function positionRowTip() {
    if (!tipView) return;
    const { top, bottom } = tipView.button.getBoundingClientRect();
    const bounds = scrollBox.getBoundingClientRect();
    rowTip.hidden = top >= bounds.bottom || bottom <= bounds.top;
    if (!rowTip.hidden) placeTip(tipView.button, rowTip, window.visualViewport, 'right');
  }

  function updateScrollEdges() {
    viewport.toggleAttribute('data-above', scrollBox.scrollTop > 1);
    viewport.toggleAttribute('data-below', scrollBox.scrollHeight - scrollBox.clientHeight - scrollBox.scrollTop > 1);
    positionRowTip();
  }

  function updateRowTip() {
    const view = tipRows.get(hoveredRow) ?? tipRows.get(document.activeElement?.dataset.groupTerminal);
    if (view !== tipView) {
      tipView?.button.removeAttribute('aria-describedby');
      tipView = view;
      rowTip.hidden = !view;
      view?.button.setAttribute('aria-describedby', rowTip.id);
    }
    if (!view) return;
    tipContent.update(summary(view.row, view.group));
    positionRowTip();
  }

  function followRowPointer(event) {
    if (event.pointerType !== 'mouse') return;
    hoveredRow = event.target.closest('[data-group-terminal]')?.dataset.groupTerminal;
    updateRowTip();
  }

  sidebarList.addEventListener('pointerover', followRowPointer);
  sidebarList.addEventListener('pointermove', followRowPointer);
  sidebarList.addEventListener('pointerleave', () => { hoveredRow = undefined; updateRowTip(); });
  sidebarList.addEventListener('focusin', updateRowTip);
  sidebarList.addEventListener('focusout', () => queueMicrotask(updateRowTip));
  scrollBox.addEventListener('scroll', updateScrollEdges, { passive: true });
  const scrollSize = new ResizeObserver(updateScrollEdges);
  scrollSize.observe(scrollBox);
  scrollSize.observe(sidebarList);
  window.visualViewport?.addEventListener('resize', positionRowTip);
  window.visualViewport?.addEventListener('scroll', positionRowTip);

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

  function updateRow(view, row, group, { expanded, selected, singleLine = false }) {
    view.row = row;
    view.group = group;
    view.el.toggleAttribute('data-single-line', singleLine);
    setAttr(view.button, 'class', 'btn text compact ' + (expanded ? 'group-sidebar-terminal terminal-summary' : 'group-sidebar-chip'));
    setAttr(view.button, 'aria-current', selected === row.id ? 'true' : null);
    setAttr(view.button, 'data-keyboard-focus', '');
    setAttr(view.button, 'aria-label', expanded ? null : t('terminal.sidebar_terminal', {
      terminal: describeTitle(row.wire).text || row.heading, state: row.state,
    }));
    setAttr(view.button, 'aria-description', singleLine ? row.state : null);
    view.menu?.setVisible(expanded);
    view.icon.update(row.wire.program, row.tone);
    if (!expanded || singleLine) tipRows.set(String(row.id), view);
    if (expanded) {
      view.menu?.setName(row.heading);
      if (singleLine) setAttr(view.button, 'title', null);
      const { row: details, options } = summary(row, group);
      view.content.update(details, { ...options, singleLine, titleTarget: view.menu && !singleLine ? view.button : null });
      syncChildren(view.button, [view.icon.el, view.content.el]);
    } else {
      setAttr(view.button, 'title', null);
      syncChildren(view.button, [view.icon.el]);
    }
  }

  function summary(row, group) {
    const activity = preferences()?.groupSidebarMode === 'status';
    const { text: name, path } = describeTitle(row.wire);
    const title = [row.notice, row.bell, row.title, row.wire.cwd]
      .find((value) => value && value !== name && value !== path && value !== row.shell);
    const state = statusOf(row);
    const statusKey = state === 'idle' && row.tone === 'accent' ? 'terminal.groupStatus.unseen' : statusLabels.get(state);
    return {
      row: { ...row, name, title },
      options: { showMark: false, nameFirst: true, shellOnDetail: true,
        statusLabel: activity ? (group?.name || t('terminal.groupUngrouped')) : t(statusKey),
        timeLabel: row.elapsed },
    };
  }

  function describeRows(list) {
    const ago = (time) => agoText(time, { seen: false, language: lang(), now: t('time.now') });
    const now = Date.now() / 1000;
    return list.map((row) => ({
      id: row.id, group: row.group,
      elapsed: row.last_output ? elapsedOutput(t, row.last_output, now) : undefined,
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown(row.id) }), wire: row,
    }));
  }

  function namedGroup(id) {
    return groups?.find((group) => group.id === id && group.kind !== 'other');
  }

  function rowState(expanded) {
    return { expanded, selected: focusedId() };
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

  function setSingleLine(on) {
    const prefs = preferences();
    if (prefs.groupSidebarSingleLine === on) return;
    closeDropdown();
    prefs.groupSidebarSingleLine = on;
    renderSidebar();
    onViewChange();
    save();
  }

  function createSection(id, kind, preference) {
    const members = h('div', { class: 'group-sidebar-items' });
    const body = h('div', { id: `group-sidebar-${kind}-${id}`, class: 'group-sidebar-body' }, members);
    const label = groupHeaderName(h, 'group-sidebar-name', { showMark: false });
    const control = groupToggle((attrs) => h('button', {
      type: 'button', class: 'btn text compact terminal-group-toggle group-sidebar-toggle', ...attrs,
    }, label.el), { bodyId: body.id, toggle: () => {
      const prefs = preferences();
      const ids = prefs[preference];
      prefs[preference] = ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id];
      renderSidebar();
      save();
    } });
    const header = groupHeader(h, 'group-sidebar-heading group-sidebar-header', control);
    header.prepend(h('h3', { class: 'group-sidebar-title' }, control));
    const el = h('section', { [`data-${kind}`]: id }, header, body);
    return { el, header, body, members, label, control };
  }

  function createGroup(id) {
    const view = createSection(id, 'group', 'expandedGroups');
    const counts = groupCounts(h, t);
    const add = iconButton(chromeIcon('newTerminal'), { size: 'compact', 'data-keyboard-focus': true, onclick: () => open(id) });
    const tools = h('div', { class: 'group-sidebar-heading-actions' }, counts.el, add);
    view.header.append(tools);
    const menu = withMenu(view.header, 'sidebar-group:' + id, (...args) => sidebarActions().section(view.group)(...args), { contextOnly: true });
    return Object.assign(view, { tools, counts, menu, add });
  }

  function updateSection(view, label, rows, expanded, open) {
    setAttr(view.header, 'hidden', expanded ? null : '');
    setAttr(view.header, 'data-folded', open ? null : '');
    setAttr(view.header, 'aria-current', !open && rows.some(({ id }) => id === focusedId()) ? 'true' : null);
    setAttr(view.control, 'aria-label', label);
    setAttr(view.control, 'aria-expanded', open);
    setAttr(view.body, 'inert', expanded && !open ? '' : null);
  }

  function updateGroup(view, { group, rows, alerts }, expanded, open) {
    view.group = group;
    const renaming = editing?.id === group.id;
    updateSection(view, group.name, rows, expanded, open);
    view.control.hidden = renaming;
    if (!renaming && view.label.el.parentElement !== view.control) view.control.append(view.label.el);
    view.label.update(group, { title: group.directory ?? group.name, editing: renaming });
    view.counts.update(rows, alerts);
    view.tools.hidden = renaming;
    view.menu.setVisible(expanded && !renaming);
    setAttr(view.add, 'title', t('terminal.groupNewTerminal'));
    setAttr(view.add, 'aria-label', t('terminal.groupNewTerminal'));
  }

  function arrangeStatuses(rows, expanded, collapsedStatuses, showRows) {
    const buckets = new Map(Array.from(statusLabels.keys(), (state) => [state, []]));
    const byId = new Map(groups.filter((group) => group.kind !== 'other').map((group) => [group.id, group]));
    for (const row of rows) buckets.get(statusOf(row)).push(row);
    const sections = statusViews(Array.from(buckets.keys()).filter((state) => buckets.get(state).length));
    for (const [state, view] of sections) {
      const name = t(statusLabels.get(state));
      const members = buckets.get(state);
      view.label.update({ name });
      updateSection(view, name, members, expanded, !collapsedStatuses.includes(state));
      setAttr(view.el, 'aria-label', name);
      showRows(view.members, members, (row) => byId.get(row.group));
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
    if (canExpand()) setExpanded(!isExpanded());
  }

  function setExpanded(expanded) {
    const prefs = preferences();
    if (prefs.groupsExpanded === expanded) return;
    const animated = !reducedMotion.matches && !sidebar.hidden && canExpand() && expanded !== isExpanded();
    const start = animated && getComputedStyle(sidebar).flexBasis;
    if (animated) holdPaneWidth(true);
    widthMotion?.cancel();
    stopControlMotions();
    prefs.groupsExpanded = expanded;
    renderSidebar();
    if (animated) {
      const end = getComputedStyle(sidebar).flexBasis;
      const timing = { duration: 240, easing: 'cubic-bezier(.2, .7, .25, 1)' };
      const motion = widthMotion = sidebar.animate({ flexBasis: [start, end] }, timing);
      controlMotions = controls.filter((button) => !button.hidden).map((button) => button.animate({ opacity: [1, .35, 1] }, timing));
      const finish = () => { if (widthMotion === motion) finishWidthMotion(); };
      motion.finished.then(finish, finish);
    } else finishWidthMotion();
    onViewChange();
    save();
  }

  function renderSidebar() {
    const prefs = preferences();
    const wasVisible = !sidebar.hidden;
    sidebar.hidden = !rows || !groups || !prefs;
    const expanded = isExpanded();
    if (editing && (sidebar.hidden || !expanded || !groups.some(({ id }) => id === editing.id))) editing.cancel();
    if (sidebar.hidden && nameDialog.open) nameDialog.close();
    tipRows.clear();
    if (sidebar.hidden) hoveredRow = undefined;
    if (sidebar.hidden) {
      finishWidthMotion();
      if (wasVisible) closeDropdown();
      updateRowTip();
      return;
    }
    sidebar.classList.toggle('sidebar-compact', !expanded);
    const activity = prefs.groupSidebarMode === 'status';
    setAttr(sidebar, 'data-view', prefs.groupSidebarMode);
    updateWidth();
    setAttr(toggle, 'aria-expanded', expanded);
    const toggleLabel = t(expanded ? 'terminal.collapse_groups' : 'terminal.expand_groups');
    setAttr(toggle, 'aria-label', toggleLabel);
    setAttr(toggle, 'title', toggleLabel);
    const modeLabel = t(activity ? 'terminal.statusView' : 'terminal.groupView');
    setAttr(mode, 'aria-pressed', activity);
    setAttr(mode, 'aria-label', modeLabel);
    setAttr(mode, 'title', modeLabel);
    density.hidden = !expanded;
    setAttr(density, 'aria-pressed', prefs.groupSidebarSingleLine);
    setAttr(density, 'aria-label', t('terminal.sidebar_single_line'));
    setAttr(density, 'title', t('terminal.sidebar_single_line'));
    create.disabled = !!groupRequest;
    setText(create, t('terminal.groupCreate'));
    $('group-warning').hidden = !groupFailed;
    setText($('group-warning'), groupFailed ? t('terminal.groupFailed') : '');
    const presented = describeRows(rows);
    const nodes = rowViews(presented.map(({ id }) => id));
    const state = { ...rowState(expanded), singleLine: expanded && prefs.groupSidebarSingleLine };
    const showRows = (parent, members, groupFor) => syncChildren(parent, members.map((row) => {
      const view = nodes.get(row.id);
      updateRow(view, row, groupFor(row), state);
      return view.el;
    }));
    const sections = activity ? arrangeStatuses(presented, expanded, prefs.collapsedStatuses, showRows)
      : arrangeGroups(presented, expanded, prefs.expandedGroups, showRows);
    if (expanded && !activity) sections.push(addGroupRow);
    syncChildren(sidebarList, sections);
    updateRowTip();
    updateScrollEdges();
  }

  document.fonts.addEventListener('loadingdone', () => {
    if (!sidebar.hidden) renderSidebar();
  });
  window.addEventListener('resize', () => {
    if (preferences()) onViewChange();
    if (sidebar.hidden) return;
    finishWidthMotion();
    if (sidebar.classList.contains('sidebar-compact') === isExpanded()) renderSidebar();
    else { updateWidth(); positionRowTip(); }
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) finishWidthMotion();
  });

  return {
    get dialogOpen() { return nameDialog.open || directoryDialog.open; },
    get pendingControlId() { return groupRequest; },
    get expanded() { return isExpanded(); },
    get expandable() { return canExpand(); },
    setMinimumPaneWidth(width = 0) { minimumPaneWidth = width; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
    setMode,
    setSingleLine,
    previewRows(list) {
      const state = rowState(true);
      return describeRows(list).map((row) => ({ row, state, group: namedGroup(row.group) }));
    },
    previewItem(id, beforeSelect) {
      const view = createRow(id, beforeSelect);
      return { el: view.el, update: ({ row, group, state }) => updateRow(view, row, group, state) };
    },
    toggle: toggleSidebar,
    dropTarget,
    showDrop,
    dropGroup,
    dragItem: {
      show(wire) {
        const [row] = describeRows([wire]);
        dragContent.update(summary(row, namedGroup(row.group)));
        dragContent.el.hidden = false;
      },
      move(x, y) {
        // Leave room for the cursor and use the same edge handling as other terminal cards.
        const anchor = { getBoundingClientRect: () => new DOMRect(x, y - 8, 1, 28) };
        placeTip(anchor, dragContent.el, window.visualViewport);
      },
      hide() { dragContent.el.hidden = true; },
    },
    heading(label, id) {
      updateGroupLabel(label, namedGroup(id));
    },
    controlReply(id, reply) {
      if (id !== groupRequest) return;
      const saved = reply?.t === Control.TERMINAL_GROUP_RESULT && reply.seq === id && reply.ok;
      finishGroupRequest(!saved);
    },
  };
}
