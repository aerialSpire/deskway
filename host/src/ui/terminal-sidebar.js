import { h, ICONS, svg } from './js/dom.js';
import { Control } from './js/proto.js';
import { closeDropdown, dropdown } from './js/views/menu.js';
import { showDialog } from './js/confirmation.js';
import { dragDivider } from './terminal-layout.js';
import { inlineRename } from './terminal-title.js';
import { groupActions, groupCounts, groupMark, groupSections, groupToggle, terminalProgress, terminalProgressClass } from '../../../web/static/js/terminal-groups.js';

const DEFAULT_WIDTH = 240;
const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const iconClass = 'btn text icon inline';
const menuOptions = { floating: 'top-layer', className: 'host-menu', align: 'start' };

export function terminalSidebar({ $, t, send, nextLink, hitRegions, ask, save, preferences, title, focusedId, visibleIds, lastShown, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, sidebarPending = false, editing;
  let minimumPaneWidth = 0, dragWidth, startX, startWidth;
  const sidebar = $('group-sidebar');
  const divider = $('group-sidebar-divider');
  const toggle = $('group-toggle');
  const sidebarList = $('group-sidebar-list');
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const icon = (image, label) => h('button', { class: iconClass, type: 'button', 'aria-label': label, title: label }, svg(image));
  const maximumWidth = () => Math.min(MAX_WIDTH, sidebar.parentElement.clientWidth - minimumPaneWidth);
  // Use numbered chips when even the smallest expanded sidebar would crowd the pane area.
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
    const link = nextLink();
    groupRequest = { link, request: { t: Control.TERMINAL_GROUP, seq: link, op: change } };
    groupFailed = false;
    renderSidebar();
    send({ cmd: 'connect', id: link });
  }

  function finishGroupRequest(failed) {
    groupRequest = undefined;
    groupFailed = failed;
    renderSidebar();
  }

  function editName(group, color, run) {
    const label = renderSidebar(true, { id: group?.id, color });
    editing = inlineRename(h, label, {
      value: group?.name ?? '', maxLength: 40, name: t(group ? 'terminal.groupRename' : 'terminal.groupCreate'),
      saveOnBlur: false,
      submit(value) {
        const name = value.trim();
        if (name && name !== group?.name) run(name);
      },
      done(interactive) {
        editing = undefined;
        if (!interactive) return;
        renderSidebar(true);
        if (group) {
          [...sidebarList.querySelectorAll('section')].find((section) => section.dataset.group === group.id)
            ?.querySelector('.group-sidebar-header .terminal-actions .dropdown > button')?.focus({ preventScroll: true });
        } else {
          $('group-create').focus({ preventScroll: true });
        }
      },
    });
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

  function dropTarget(element, terminal) {
    if (sidebar.hidden || !isExpanded() || !sidebarList.contains(element)) return;
    const header = element.closest('.group-sidebar-header');
    const ungrouped = element.closest('.group-sidebar-ungrouped');
    const group = header && groups.find(({ id }) => id === header.parentElement.dataset.group);
    if (!group && !ungrouped) return;
    const row = rows.find(({ id }) => id === terminal);
    if (!row) return;
    if (group?.kind === 'workspace' && group.id !== row.workspace_group) return { forbidden: true };
    if (groupRequest) return;
    if (group?.kind === 'custom' && group.id !== row.group) {
      return { membership: { terminal, group: group.id }, rect: header.getBoundingClientRect() };
    }
    if ((ungrouped || group?.kind === 'workspace') && groups.some(({ id, kind }) => id === row.group && kind === 'custom')) {
      return { membership: { terminal }, rect: (ungrouped ?? header).getBoundingClientRect() };
    }
  }

  function dropGroup({ group, terminal }) {
    const actions = sidebarActions();
    if (group) actions.assign(group, { terminal });
    else actions.unassign(terminal);
  }

  function withMenu(surface, key, name, items, add = null) {
    const button = icon(ICONS.more, t('terminal.groupMenu', { name }));
    const anchored = dropdown(key, button, items, menuOptions);
    const point = dropdown(key, null, items, menuOptions);
    surface.append(h('div', { class: 'terminal-actions' }, add, anchored.el), point.el);
    surface.addEventListener('contextmenu', (event) => {
      if (event.target.closest('.menu, input')) return;
      event.preventDefault();
      point.open({ x: event.clientX, y: event.clientY });
    });
    return surface;
  }

  function terminalRow(row, group, actions, expanded, selected, visible) {
    const number = t('terminal.window_tab', row);
    const tooltip = [expanded ? null : group?.name, number, row.label, row.detail, row.notice?.text,
      row.inUse && t('terminal.groupInUse')].filter(Boolean).join(' · ');
    const dot = h('span', { class: terminalProgressClass(row.tone), 'aria-hidden': 'true' });
    const button = h('button', { class: expanded ? 'btn text compact group-sidebar-terminal' : 'btn text compact group-sidebar-chip',
      type: 'button', title: tooltip, 'aria-label': expanded ? null : tooltip,
      'aria-current': selected === row.id ? 'true' : null, 'data-group-terminal': row.id,
      onclick: () => select(row), onpointerdown: (event) => drag(event, row.id) },
    dot, expanded ? h('span', { class: 'group-sidebar-number' }, number) : h('span', { class: 'tab-title' }, String(row.id)),
    expanded && row.label ? h('bdi', {}, row.label) : null,
    expanded && row.inUse ? h('span', { class: 'warn group-sidebar-use' }, t('terminal.groupInUse')) : null);
    const surface = h('div', { class: 'group-sidebar-row', 'data-visible': visible.has(row.id) ? '' : null }, button);
    return expanded ? withMenu(surface, `sidebar-row:${row.id}`, number, actions.row(row, group)) : surface;
  }

  function updateGroupCurrent(header, rows, expanded) {
    const selected = focusedId();
    if (!expanded && rows.some(({ id }) => id === selected)) header.setAttribute('aria-current', 'true');
    else header.removeAttribute('aria-current');
  }

  function groupHeader(group, rows, alerts, actions, body, renaming) {
    const { id, name } = group;
    const control = groupToggle(h, svg(ICONS.chevron), {
      bodyId: body.id, name, expanded: !body.inert, size: 'inline', toggle: () => {
        const expanded = body.inert;
        body.inert = !expanded;
        control.setAttribute('aria-expanded', String(expanded));
        updateGroupCurrent(header, rows, expanded);
        const prefs = preferences();
        prefs.expandedGroups = expanded ? [...prefs.expandedGroups, id] : prefs.expandedGroups.filter((groupId) => groupId !== id);
        save();
      },
    });
    const header = h('div', { class: 'group-sidebar-header' }, control,
      group.kind === 'custom' ? groupMark(h, group.color) : null,
      h('span', { class: 'group-sidebar-name', title: group.directory ?? name }, h('bdi', {}, name)));
    updateGroupCurrent(header, rows, !body.inert);
    if (renaming) return header;
    header.append(...groupCounts(h, t, rows, alerts));
    const add = icon(ICONS.plus, t('terminal.groupNewTerminal'));
    add.onclick = () => actions.open(group.id);
    return withMenu(header, `sidebar-group:${group.id}`, name, actions.section(group), add);
  }

  function toggleSidebar() {
    const prefs = preferences();
    prefs.groupsExpanded = !isExpanded();
    renderSidebar(true);
    save();
  }

  function flushSidebar() {
    queueMicrotask(() => { if (sidebarPending) renderSidebar(); });
  }

  sidebarList.addEventListener('focusout', flushSidebar);
  sidebarList.addEventListener('toggle', flushSidebar, true);

  function renderSidebar(force = false, draft) {
    const prefs = preferences();
    sidebar.hidden = !rows || !groups || !prefs;
    const expanded = isExpanded();
    if (force || !expanded || sidebar.hidden) editing?.cancel();
    if (sidebar.hidden) {
      sidebarPending = false;
      return;
    }
    sidebar.classList.toggle('sidebar-compact', !expanded);
    updateWidth();
    toggle.replaceChildren(svg(ICONS.chevron));
    toggle.setAttribute('aria-expanded', String(expanded));
    $('group-create').disabled = !!groupRequest;
    $('group-create').title = t('terminal.groupCreate');
    $('group-warning').hidden = !groupFailed || !expanded;
    $('group-warning').textContent = groupFailed ? t('terminal.groupFailed') : '';
    const presented = rows.map((row) => ({
      ...row, ...terminalProgress(row, t, lastShown(row.id)), label: title(row), inUse: row.attached && !row.here,
    }));
    const { ungrouped, sections } = groupSections(groups, presented);
    if (!force && expanded && (editing || sidebarList.querySelector('[role="menu"]:not([hidden]), .group-sidebar-row :focus, .group-sidebar-header .terminal-group-toggle:focus-visible'))) {
      sidebarPending = true;
      return;
    }
    sidebarPending = false;
    const actions = sidebarActions();
    const selected = focusedId();
    const visible = new Set(visibleIds());
    const looseRows = ungrouped.map((row) => terminalRow(row, undefined, actions, expanded, selected, visible));
    const content = sections.map(({ group, rows, alerts }) => {
      const members = rows.map((row) => terminalRow(row, group, actions, expanded, selected, visible));
      const body = expanded && h('div', { id: `group-sidebar-section-${group.id}`, class: 'group-sidebar-body',
        inert: !prefs.expandedGroups.includes(group.id) }, h('div', {}, members));
      return h('section', { 'data-group': group.id, 'data-color': group.color,
        class: group.kind === 'custom' ? 'terminal-group-mark' : null },
      expanded ? [groupHeader(group, rows, alerts, actions, body, draft?.id === group.id), body] : members);
    });
    const newHeader = draft && draft.id === undefined ? h('div', { class: 'group-sidebar-header' },
      groupMark(h, draft.color), h('span', { class: 'group-sidebar-name' })) : null;
    sidebarList.replaceChildren(h('div', { class: 'group-sidebar-ungrouped' }, looseRows),
      ...(newHeader ? [newHeader] : []), ...content);
    return newHeader?.lastElementChild ?? content.find((section) => section.dataset.group === draft?.id)
      ?.querySelector('.group-sidebar-name');
  }

  toggle.onclick = toggleSidebar;
  $('group-create').replaceChildren(svg(ICONS.plus));
  $('group-create').onclick = () => sidebarActions().create();
  window.addEventListener('resize', () => {
    if (sidebar.hidden) return;
    if (sidebar.classList.contains('sidebar-compact') === isExpanded()) renderSidebar();
    else updateWidth();
  });

  return {
    get dialogOpen() { return directoryDialog.open; },
    setMinimumPaneWidth(width = 0) { minimumPaneWidth = width; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
    dropTarget,
    dropGroup,
    heading(label, id) {
      const group = groups?.find((group) => group.id === id && group.kind !== 'other');
      label.hidden = !group;
      if (group) {
        label.replaceChildren(groupMark(h, group.color), h('bdi', {}, group.name));
        label.title = group.directory ?? group.name;
      }
    },
    connected(id) {
      if (id !== groupRequest?.link) return false;
      send({ cmd: 'send', id, binary: false, data: JSON.stringify(groupRequest.request) });
      return true;
    },
    message(id, binary, data) {
      if (id !== groupRequest?.link || binary) return false;
      const reply = JSON.parse(data);
      if (reply.t === Control.TERMINAL_GROUP_RESULT && reply.seq === groupRequest.request.seq) finishGroupRequest(!reply.ok);
      return true;
    },
    ended(id) {
      if (id !== groupRequest?.link) return false;
      finishGroupRequest(true);
      return true;
    },
  };
}
