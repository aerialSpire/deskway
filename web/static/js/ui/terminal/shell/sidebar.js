import { byId as $, h, svg } from '../../../core/dom.js';
import { iconButton, ICONS } from '../../controls.js';
import { reducedMotion, reducedMotionQuery } from '../../../core/env.js';
import { t } from '../../../core/i18n.js';
import { closeDropdown, dropdown } from '../../menu.js';
import { holdToOpen } from '../../hold-menu.js';
import { placeTip } from '../../tip.js';
import { dialogClose, showDialog } from '../../confirmation.js';
import { chooseOne } from '../../choice-dialog.js';
import { dragDivider } from '../../split-divider.js';
import { sidebarDrop } from './drag.js';
import { inlineRename } from './title.js';
import { keyedViews, setAttr, setText, syncChildLists, syncChildren } from '../../dom-update.js';
import { groupActions, groupCounts, groupHeader, groupHeaderName, groupSections, groupToggle, terminalStatus, terminalStatuses, toggleFold } from '../terminal-groups.js';

const DEFAULT_WIDTH = 240;
const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
// `scope`, where one sidebar serves several computers: partitions(rows, groups, all) splits the terminals by computer;
// lead(expanded), heading(id, expanded) and content(expanded) give what stands above the list, over a partition and in
// place of the terminals; expansion keeps whether the sidebar is open; canCreate and chooseComputer serve new groups.
// A tool may show the terminals its own way: byStatus() true lists them by status only (no groups, so no group
// actions and no dragging into one), shows(row) keeps only its own (the AI tool's programs). A heading may bring rows
// of its own under it (an array).
const menuOptions = { className: 'menu-scroll', align: 'start', compact: true };

// A ⋯ button for the surface's menu, which a right-click on the surface opens as well. The button
// goes `into` a heading's actions, or into actions of its own on a row. A heading's menu also
// opens on a touch hold and from the keyboard's menu key (`hold`).
export function rowMenu(surface, key, items, { into, hold = false } = {}) {
  const button = iconButton(ICONS.more, { size: 'compact', 'data-keyboard-focus': hold || undefined });
  const anchored = dropdown(key, button, items, menuOptions);
  const point = dropdown(key, null, items, { ...menuOptions, keyboard: hold });
  const actions = into ? null : h('div', { class: 'terminal-actions' });
  (into ?? actions).append(anchored.el);
  if (actions) surface.append(actions);
  surface.append(point.el);
  let enabled = true;
  const allows = (event) => enabled && !event.target.closest('.menu, input, .group-sidebar-heading-actions, .side-actions');
  if (hold) {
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
    setName(label) {
      setAttr(button, 'aria-label', label);
      setAttr(button, 'title', label);
    },
    // `visible`: the menu opens at all (a right-click, a hold); `shown`: its ⋯ stands on the surface, as it does only
    // where the surface has room for it (an expanded sidebar's row, not a folded one's chip).
    setVisible(visible, shown = visible) {
      enabled = visible;
      if (!visible) { anchored.close(); point.close(); }
      if (!shown) anchored.close();
      // Its ⋯ goes with it, in its own actions or in the surface's: a ⋯ that opens nothing is never shown.
      if (actions) actions.hidden = !shown;
      else anchored.el.hidden = !shown;
    },
    refresh() { anchored.refresh(); point.refresh(); },
    keepOpenIn(root, live) { anchored.keepOpenIn(root, live); point.keepOpenIn(root, live); },
  };
}

export function terminalSidebar({ source, root, signal, scope, extraItems, hitRegions, ask, save, preferences, onViewChange, focusedId, cards, dragCard, open, select, drag }) {
  let groupRequest, groupFailed = false, editing;
  let minimumPaneWidth = 0, dragWidth, startX, startWidth;
  const sidebar = $('group-sidebar');
  const workspace = sidebar.parentElement;
  const divider = $('group-sidebar-divider');
  const scrollBox = $('group-sidebar-scroll');
  const viewport = scrollBox.parentElement;
  const sidebarList = $('group-sidebar-list');
  let widthMotion, controlMotions = [];
  const toggle = iconButton(svg(ICONS.sidebar), {
    size: 'compact',
    id: 'group-toggle', class: 'terminal-group-toggle', 'aria-controls': sidebarList.id, 'data-keyboard-focus': true,
    onclick: toggleSidebar,
  });
  const create = iconButton(svg(ICONS.newGroup), {
    size: 'compact', id: 'group-create',
    'aria-haspopup': 'dialog', 'data-keyboard-focus': true,
    onclick: () => {
      const run = (computer) => sidebarActions(computer).create();
      if (scope) scope.chooseComputer(run);
      else run();
    },
  });
  const mode = iconButton(svg(ICONS.sidebarMode), {
    size: 'compact', id: 'group-view-mode', 'aria-controls': sidebarList.id, 'data-keyboard-focus': true,
    onclick: () => setView('groupSidebarMode', preferences().groupSidebarMode === 'status' ? 'groups' : 'status'),
  });
  const density = iconButton(svg(ICONS.compactRows), {
    size: 'compact', id: 'group-single-line', 'aria-controls': sidebarList.id, 'data-keyboard-focus': true,
    onclick: () => setView('groupSidebarSingleLine', !preferences().groupSidebarSingleLine),
  });
  const controls = [create, mode, density, toggle];
  sidebar.querySelector('.group-sidebar-footer').append(...controls);
  const rowViews = keyedViews(createRow);
  const groupViews = keyedViews(createGroup);
  const statusViews = keyedViews((id) => createSection(id, 'status', 'collapsedStatuses'));
  let groupNodes;
  const nameDialog = $('group-name-dialog');
  const nameField = $('group-name-field');
  const confirmName = $('group-name-confirm');
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const tipContent = cards.card({ id: 'group-chip-tip', role: 'tooltip' });
  const rowTip = tipContent.el;
  root.append(rowTip);
  const drop = sidebarDrop({
    source, scope, root, sidebarList, scrollBox, dragCard, members: (id) => groupNodes.get(id).members,
    enabled: () => !sidebar.hidden && isExpanded() && !byStatus() && !groupRequest,
  });
  const tipRows = new Map();
  let hoveredRow, tipView;
  const maximumWidth = () => Math.min(MAX_WIDTH, workspace.clientWidth - minimumPaneWidth);
  // Keep enough room for a terminal when even the smallest expanded sidebar would crowd it.
  const canExpand = () => maximumWidth() >= MIN_WIDTH;
  const expansion = scope?.expansion ?? { get: () => preferences()?.groupsExpanded, set: (expanded) => { preferences().groupsExpanded = expanded; } };
  const preferredExpanded = () => expansion.get() ?? (innerWidth >= 900);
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
    axis: 'x',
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
  dialogClose(nameDialog, () => nameDialog.close());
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
  dialogClose(directoryDialog, () => directoryDialog.close());
  directoryDialog.addEventListener('close', () => hitRegions());

  async function editGroup(operation, computer) {
    if (!source.rows || groupRequest) return;
    groupRequest = source.control({ kind: 'group', operation, computer });
    groupFailed = false;
    renderSidebar();
    groupFailed = !await groupRequest;
    groupRequest = undefined;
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

  function sidebarActions(computer) {
    return groupActions({ h, t, groups: computer ? source.groups.filter((group) => group.computer === computer) : source.groups,
      edit: (operation) => editGroup(operation, computer), open, showMoveMarks: false,
      input: (group, run) => group ? renameGroup(group, run) : promptGroupName(run), directory: editDirectory,
      confirm: (title, label, run) => ask(title, '', label, run, true),
      choose: (request) => chooseOne({ ...request, cancelLabel: t('common.cancel') }),
    });
  }

  function dropGroup({ group, terminal, before }) {
    sidebarActions().assign(group, { terminal, before });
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
    tipContent.update(view.row);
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
  window.visualViewport?.addEventListener('resize', positionRowTip, { signal });
  window.visualViewport?.addEventListener('scroll', positionRowTip, { signal });

  function createRow(id) {
    const view = cards.item(id, { onSelect: select, onPointerDown: (event) => drag(event, id) });
    const menu = rowMenu(view.el, 'sidebar-row:' + id, (...args) => rowItems(view.row.sourceRow)(...args));
    return Object.assign(view, { menu });
  }

  // What a terminal's ⋯ offers in every view: its groups only where they show, then what is done with it (its desktop,
  // its files, putting it back, ending it).
  function rowItems(row) {
    return (item, heading, separator) => [
      ...byStatus() ? [] : sidebarActions(row.computer).row(row, cards.namedGroup(row.group) ?? {})(item, heading, separator),
      ...extraItems?.(row, item) ?? []];
  }

  // Listed by status: the tool asks for it, or the person chose it.
  const byStatus = () => scope?.byStatus?.() || preferences()?.groupSidebarMode === 'status';

  function updateRow(view, row, state, folded) {
    const previous = view.group;
    view.update(row, state);
    view.group = cards.namedGroup(row.group);
    view.menu.setVisible(state.expanded || !!extraItems, state.expanded);
    if (state.expanded || extraItems) view.menu.setName(t('terminal.groupMenu', { name: row.heading }));
    if (previous && previous.id !== row.group) {
      if (folded) view.menu.keepOpenIn(sidebar, () => source.rows?.some(({ id }) => id === row.id));
      if (previous.kind === 'custom' || view.group?.kind === 'custom') view.menu.refresh();
    }
    if (!state.expanded || state.singleLine) tipRows.set(String(row.id), view);
  }

  // A sidebar view preference: the status or group view, and one-line density.
  function setView(key, value) {
    const prefs = preferences();
    if (prefs[key] === value) return;
    closeDropdown();
    editing?.cancel();
    prefs[key] = value;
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
    }, label.el), { bodyId: body.id, toggle: () => toggleFold(preferences()[preference], id, () => {
      renderSidebar();
      save();
    }) });
    const header = groupHeader(h, 'group-sidebar-heading group-sidebar-header', control);
    header.prepend(h('h3', { class: 'group-sidebar-title' }, control));
    const el = h('section', { [`data-${kind}`]: id }, header, body);
    return { el, header, body, members, label, control };
  }

  function createGroup(id) {
    const view = createSection(id, 'group', 'foldedGroups');
    const counts = groupCounts(h, t);
    const add = iconButton(svg(ICONS.newTerminal), { size: 'compact', 'data-keyboard-focus': true, onclick: () => open({ group: id }) });
    const tools = h('div', { class: 'group-sidebar-heading-actions' }, counts.el, add);
    view.header.append(tools);
    const menu = rowMenu(view.header, 'sidebar-group:' + id, (...args) => sidebarActions(view.group.computer).section(view.group)(...args),
      { into: tools, hold: true });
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
    view.menu.setName(t('terminal.groupMenu', { name: group.name }));
    setAttr(view.add, 'title', t('terminal.groupNewTerminal'));
    setAttr(view.add, 'aria-label', t('terminal.groupNewTerminal'));
  }

  function statusSections(rows) {
    const buckets = new Map(Array.from(terminalStatuses.keys(), (state) => [state, []]));
    for (const row of rows) buckets.get(terminalStatus(row.sourceRow)).push(row);
    return Array.from(buckets, ([state, rows]) => ({ state, rows })).filter(({ rows }) => rows.length);
  }

  function arrangeStatuses(partitions, expanded, collapsedStatuses, showRows) {
    const sections = partitions.map(({ id, rows, heading }) => ({
      heading, statuses: statusSections(rows).map((section) => ({
        ...section, key: heading ? id + ':' + section.state : section.state,
      })),
    }));
    const views = statusViews(sections.flatMap(({ statuses }) => statuses.map(({ key }) => key)));
    return sections.flatMap(({ heading, statuses }) => [...[heading].flat(), ...statuses.map(({ state, rows, key }) => {
      const view = views.get(key);
      const name = t(terminalStatuses.get(state));
      view.label.update({ name });
      updateSection(view, name, rows, expanded, !collapsedStatuses.includes(key));
      setAttr(view.el, 'aria-label', name);
      showRows(view.members, rows);
      return view.el;
    })].filter(Boolean));
  }

  function arrangeGroups(partitions, expanded, foldedGroups, showRows) {
    const buckets = partitions.map(({ rows, groups, heading }) => {
      const sections = groupSections(groups, rows);
      return { heading, sections: expanded ? sections : sections.filter(({ rows }) => rows.length) };
    });
    groupNodes = groupViews(buckets.flatMap(({ sections }) => sections.map(({ group }) => group.id)));
    return buckets.flatMap(({ heading, sections }) => [...[heading].flat(), ...sections.map((section) => {
        const view = groupNodes.get(section.group.id);
        const folded = foldedGroups.includes(section.group.id);
        updateGroup(view, section, expanded, !folded);
        showRows(view.members, section.rows, expanded && folded);
        return view.el;
      })].filter(Boolean));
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
    workspace.style.removeProperty('--held-sidebar-width');
    workspace.removeAttribute('data-sidebar-motion');
  }

  function toggleSidebar() {
    if (canExpand()) setExpanded(!isExpanded());
  }

  function setExpanded(expanded) {
    if (expansion.get() === expanded) return;
    const animated = !reducedMotion() && !sidebar.hidden && canExpand() && expanded !== isExpanded();
    const start = animated && getComputedStyle(sidebar).flexBasis;
    // Keep the original allocation even when a second press reverses the motion.
    if (animated && !widthMotion) {
      workspace.style.setProperty('--held-sidebar-width', start);
      workspace.setAttribute('data-sidebar-motion', '');
    }
    widthMotion?.cancel();
    stopControlMotions();
    expansion.set(expanded);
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

  const partitions = (all) => scope?.partitions(source.rows, source.groups, all) ?? [{ id: '', rows: source.rows, groups: source.groups }];
  const sidebarRows = (rows) => cards.describe(rows.filter((row) => row.group !== undefined && (scope?.shows?.(row) ?? true)));

  function waitingAfter(id) {
    if (!source.rows || !source.groups) return;
    const status = byStatus();
    const ordered = partitions(true).flatMap(({ groups, rows }) => {
      const listed = sidebarRows(rows);
      return (status ? statusSections(listed) : groupSections(groups, listed)).flatMap(({ rows }) => rows);
    });
    const index = ordered.findIndex((row) => row.id === id);
    const waiting = ({ sourceRow }) => terminalStatus(sourceRow) === 'waiting';
    return (ordered.slice(index + 1).find(waiting) ?? (index > 0 ? ordered.slice(0, index).find(waiting) : undefined))?.sourceRow;
  }

  function renderSidebar() {
    const prefs = preferences();
    const wasVisible = !sidebar.hidden;
    sidebar.hidden = !source.rows || !source.groups || !prefs;
    const expanded = isExpanded();
    if (editing && (sidebar.hidden || !expanded || !source.groups.some(({ id }) => id === editing.id))) editing.cancel();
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
    const activity = byStatus();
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
    const lead = scope?.lead(expanded) ?? [];
    const content = scope?.content(expanded);
    mode.hidden = !!content || !!scope?.byStatus?.();
    density.hidden = !expanded || !!content;
    setAttr(density, 'aria-pressed', prefs.groupSidebarSingleLine);
    setAttr(density, 'aria-label', t('terminal.sidebar_single_line'));
    setAttr(density, 'title', t('terminal.sidebar_single_line'));
    create.hidden = activity || !!content;
    create.disabled = !!groupRequest || (scope && !scope.canCreate());
    const createLabel = t('terminal.groupCreate');
    setAttr(create, 'aria-label', createLabel);
    setAttr(create, 'title', createLabel);
    $('group-warning').hidden = !groupFailed;
    setText($('group-warning'), groupFailed ? t('terminal.groupFailed') : '');
    if (content) {
      syncChildren(sidebarList, [...lead, ...content]);
      updateRowTip();
      updateScrollEdges();
      return;
    }
    const presented = partitions().map((partition) => ({
      ...partition, heading: scope?.heading(partition.id, expanded), rows: sidebarRows(partition.rows),
    }));
    const nodes = rowViews(presented.flatMap(({ rows }) => rows.map(({ id }) => id)));
    const state = { expanded, selected: focusedId(), singleLine: expanded && prefs.groupSidebarSingleLine };
    const lists = [];
    const showRows = (parent, members, folded) => lists.push([parent, members.map((row) => {
      const view = nodes.get(row.id);
      updateRow(view, row, state, folded);
      return view.el;
    })]);
    const sections = activity ? arrangeStatuses(presented, expanded, prefs.collapsedStatuses, showRows)
      : arrangeGroups(presented, expanded, prefs.foldedGroups, showRows);
    syncChildLists([[sidebarList, [...lead, ...sections]], ...lists]);
    updateRowTip();
    updateScrollEdges();
  }

  document.fonts.addEventListener('loadingdone', () => {
    if (!sidebar.hidden) renderSidebar();
  }, { signal });
  window.addEventListener('resize', () => {
    if (preferences()) onViewChange();
    if (sidebar.hidden) return;
    finishWidthMotion();
    if (sidebar.classList.contains('sidebar-compact') === isExpanded()) renderSidebar();
    else { updateWidth(); positionRowTip(); }
  }, { signal });
  // A motion already running stops when the person asks for less motion.
  reducedMotionQuery.addEventListener('change', () => {
    if (reducedMotion()) finishWidthMotion();
  }, { signal });
  signal.addEventListener('abort', () => { scrollSize.disconnect(); finishWidthMotion(); }, { once: true });

  return {
    get expanded() { return isExpanded(); },
    get expandable() { return canExpand(); },
    setMinimumPaneWidth(width = 0) { minimumPaneWidth = width; },
    render: renderSidebar,
    firstComputer: () => scope && partitions().find(({ rows }) => rows.some(({ group }) => group !== undefined))?.id,
    waitingAfter,
    setView,
    toggle: toggleSidebar,
    dropTarget: drop.target,
    showDrop: drop.show,
    dropGroup,
  };
}
