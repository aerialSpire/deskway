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
const menuOptions = { floating: 'top-layer', className: 'host-menu', align: 'start' };
const glyph = (paths, size = 16) =>
  `<svg viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const sidebarIcon = glyph('<rect x="1.8" y="3" width="14.4" height="12" rx="2.2"/><path d="M7.1 3v12"/><path class="sidebar-arrow" d="m11 6.6 2.4 2.4-2.4 2.4"/>', 18);
const groupIcon = glyph('<path d="M1.6 4.9a1.5 1.5 0 0 1 1.5-1.5h2.7l1.3 1.5h5.8a1.5 1.5 0 0 1 1.5 1.5v5.1a1.5 1.5 0 0 1-1.5 1.5H3.1a1.5 1.5 0 0 1-1.5-1.5Z"/>');
const newGroupIcon = glyph('<path d="M14.3 7V6.3a1.5 1.5 0 0 0-1.5-1.5H7.2L5.9 3.3H3.1a1.5 1.5 0 0 0-1.5 1.5v6.5a1.5 1.5 0 0 0 1.5 1.5h4.2m4.1-4.4v5.2m-2.6-2.6h5.2"/>');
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

export function terminalSidebar({ $, t, lang, send, nextLink, hitRegions, ask, save, preferences, defaultShell, focusedId, visibleIds, lastShown, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, editing;
  let minimumPaneWidth = 0, dragWidth, startX, startWidth;
  const sidebar = $('group-sidebar');
  const divider = $('group-sidebar-divider');
  const scrollBox = $('group-sidebar-scroll');
  const viewport = scrollBox.parentElement;
  const sidebarList = $('group-sidebar-list');
  const toolbar = sidebar.querySelector('.group-sidebar-tools');
  const toggle = iconButton(sidebarIcon, {
    size: 'compact',
    id: 'group-toggle', class: 'terminal-group-toggle', 'aria-controls': sidebarList.id,
    onclick: toggleSidebar,
  });
  const create = iconButton(newGroupIcon, {
    size: 'compact',
    id: 'group-create', 'data-i18n-attr': 'aria-label=terminal.groupCreate',
    onclick: () => sidebarActions().create(),
  });
  toolbar.append(h('div', { class: 'terminal-actions' }, create, toggle));
  const ungroupedList = h('div', { class: 'group-sidebar-ungrouped' });
  const rowViews = keyedViews(createRow);
  const groupViews = keyedViews(createGroup);
  let groupNodes;
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const tipContent = terminalRowContent(h, t);
  const chipTip = h('div', { id: 'group-chip-tip', class: 'tip-surface group-sidebar-tip', role: 'tooltip', hidden: true },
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

  function editName(group, color, run) {
    const name = group ? groupNodes.get(group.id)?.label : groupHeaderName(h, 'group-sidebar-name');
    if (!name) return;
    if (!group) name.update({ kind: 'custom', name: '', color });
    const draft = group ? null : h('div', { class: 'group-sidebar-header' }, name.el);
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
        editing = undefined;
        if (!interactive) return;
        renderSidebar();
        if (group) {
          [...sidebarList.querySelectorAll('section')].find((section) => section.dataset.group === group.id)
            ?.querySelector('.group-sidebar-header .terminal-actions .dropdown > button')?.focus({ preventScroll: true });
        } else {
          $('group-create').focus({ preventScroll: true });
        }
      },
    });
    editing = { ...editor, label, draft, id: group?.id };
    renderSidebar();
    label.scrollIntoView({ block: 'nearest' });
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
    if (sidebar.hidden || !isExpanded() || groupRequest || !sidebarList.contains(element)) return;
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
    const top = Math.max(toolbar.getBoundingClientRect().bottom, Math.min(edge - 1, viewport.bottom - 2));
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
      placeTip(noteAnchor, dropNote, window.visualViewport, 'right');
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
    tipContent.update({ ...view.row, heading: view.row.name || view.row.shell || t('terminal.unnamed'), name: '' },
      { showMark: false, showShell: false });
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

  function createRow(id) {
    const badge = h('span', { class: 'sidebar-badge' });
    const icon = h('span', { class: 'sidebar-app-icon', 'aria-hidden': 'true' }, svg(defaultTerminal), badge);
    const content = terminalRowContent(h, t);
    const button = h('button', { type: 'button', 'data-group-terminal': id,
      onclick: () => select(view.row.wire), onpointerdown: (event) => drag(event, id) });
    const el = h('div', { class: 'group-sidebar-row' }, button);
    const menu = withMenu(el, 'sidebar-row:' + id, (...args) => sidebarActions().row(view.row, view.group)(...args));
    const view = { el, button, icon, badge, content, menu };
    return view;
  }

  function updateRow(view, row, group, { expanded, selected, visible }) {
    view.row = row;
    view.group = group;
    setAttr(view.el, 'data-visible', visible.has(row.id) ? '' : null);
    setAttr(view.button, 'class', 'btn text compact ' + (expanded ? 'group-sidebar-terminal' : 'group-sidebar-chip'));
    setAttr(view.button, 'aria-current', selected === row.id ? 'true' : null);
    setAttr(view.button, 'data-keyboard-focus', '');
    setAttr(view.button, 'aria-label', expanded ? null : t('terminal.sidebar_terminal', {
      terminal: row.name || row.heading, state: row.state,
    }));
    view.menu.setVisible(expanded);
    const image = programIcons.get(row.wire.program);
    if (view.image !== image) {
      view.image = image;
      view.icon.firstElementChild.replaceWith(image ? h('img', { src: image, alt: '' }) : svg(defaultTerminal));
    }
    if (view.badge.dataset.tone !== row.tone) {
      view.badge.dataset.tone = row.tone;
      view.badge.replaceChildren(row.tone === 'working' ? terminalProgressMark(h, row.tone) : svg(badgeIcons[row.tone]));
    }
    if (expanded) {
      view.content.update(row, { titleTarget: view.button, showShell: row.shell !== defaultShell(),
        showMark: false, nameFirst: true, statusLabel: row.state });
      view.menu.setName(row.heading);
      syncChildren(view.button, [view.icon, view.content.el]);
    } else {
      setAttr(view.button, 'title', null);
      chips.set(String(row.id), view);
      syncChildren(view.button, [view.icon]);
    }
  }

  function createGroup(id) {
    const members = h('div');
    const body = h('div', { id: 'group-sidebar-section-' + id, class: 'group-sidebar-body' }, members);
    const control = groupToggle(iconButton, glyph('<path d="m6.25 4.5 3.5 3.5-3.5 3.5"/>'), { bodyId: body.id, toggle: () => {
      const prefs = preferences();
      prefs.expandedGroups = body.inert ? [...prefs.expandedGroups, id] : prefs.expandedGroups.filter((groupId) => groupId !== id);
      renderSidebar();
      save();
    } });
    const label = groupHeaderName(h, 'group-sidebar-name');
    label.el.prepend(svg(groupIcon));
    const counts = groupCounts(h, t);
    const header = groupHeader(h, 'group-sidebar-header', control, label.el, counts.el);
    const el = h('section', { 'data-group': id }, header, body);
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
    setAttr(view.el, 'class', custom ? 'terminal-group-mark' : null);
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

  function toggleSidebar() {
    if (sidebar.hidden || !canExpand()) return;
    const prefs = preferences();
    prefs.groupsExpanded = !isExpanded();
    renderSidebar();
    save();
  }

  function renderSidebar() {
    const prefs = preferences();
    const wasVisible = !sidebar.hidden;
    sidebar.hidden = !rows || !groups || !prefs;
    const expanded = isExpanded();
    if (!expanded || sidebar.hidden || (editing?.id && !groups.some(({ id }) => id === editing.id))) editing?.cancel();
    chips.clear();
    if (expanded || sidebar.hidden) hoveredChip = undefined;
    if (sidebar.hidden) {
      if (wasVisible) closeDropdown();
      updateChipTip();
      return;
    }
    sidebar.classList.toggle('sidebar-compact', !expanded);
    updateWidth();
    setAttr(toggle, 'aria-expanded', expanded);
    const toggleLabel = t(expanded ? 'terminal.collapse_groups' : 'terminal.expand_groups');
    setAttr(toggle, 'aria-label', toggleLabel);
    setAttr(toggle, 'title', toggleLabel);
    create.disabled = !!groupRequest;
    create.title = t('terminal.groupCreate');
    $('group-warning').hidden = !groupFailed || !expanded;
    setText($('group-warning'), groupFailed ? t('terminal.groupFailed') : '');
    const ago = (time) => agoText(time, { seen: false, language: lang(), now: t('time.now') });
    const presented = rows.map((row) => ({
      id: row.id, number: '#' + row.id, group: row.group,
      ...terminalRowDetails(row, t, ago, { lastShown: lastShown(row.id) }), wire: row,
    }));
    const { ungrouped, sections: allSections } = groupSections(groups, presented);
    const sections = expanded ? allSections : allSections.filter(({ rows }) => rows.length);
    const nodes = rowViews(presented.map(({ id }) => id));
    groupNodes = groupViews(sections.map(({ group }) => group.id));
    const selected = focusedId();
    const visible = new Set(visibleIds());
    const state = { expanded, selected, visible };
    const showRows = (parent, members, group) => syncChildren(parent, members.map((row) => {
      const view = nodes.get(row.id);
      updateRow(view, row, group, state);
      return view.el;
    }));
    showRows(ungroupedList, ungrouped);
    for (const section of sections) {
      const view = groupNodes.get(section.group.id);
      updateGroup(view, section, expanded, prefs.expandedGroups.includes(section.group.id));
      showRows(view.members, section.rows, section.group);
    }
    syncChildren(sidebarList, [ungroupedList, editing?.draft, ...Array.from(groupNodes.values(), ({ el }) => el)]);
    updateChipTip();
    updateScrollEdges();
  }

  document.fonts.addEventListener('loadingdone', () => {
    if (!sidebar.hidden) renderSidebar();
  });
  window.addEventListener('resize', () => {
    if (sidebar.hidden) return;
    if (sidebar.classList.contains('sidebar-compact') === isExpanded()) renderSidebar();
    else { updateWidth(); positionChipTip(); }
  });

  return {
    get dialogOpen() { return directoryDialog.open; },
    get pendingControlId() { return groupRequest; },
    setMinimumPaneWidth(width = 0) { minimumPaneWidth = width; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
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
