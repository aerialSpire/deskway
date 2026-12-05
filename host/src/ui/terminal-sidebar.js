import { h, ICONS, svg } from './js/dom.js';
import { Control } from './js/proto.js';
import { closeDropdown, dropdown } from './js/views/menu.js';
import { showDialog } from './js/confirmation.js';
import { inlineRename } from './terminal-title.js';
import { alertCount, groupActions, groupMark, groupSections, groupToggle, memberCount, terminalProgress } from '../../../web/static/js/terminal-groups.js';

const sidebarExpanded = (saved, wide) => typeof saved === 'boolean' ? saved : wide;
const iconClass = 'btn text icon inline';
const menuOptions = { floating: 'top-layer', className: 'host-menu', align: 'start' };

export function terminalSidebar({ $, t, send, nextLink, hitRegions, ask, save, preferences, title, focusedId, visibleIds, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, groupTimer, sidebarPending = false, editing;
  const wideSidebar = matchMedia('(min-width: 900px)');
  const sidebarList = $('group-sidebar-list');
  const directoryDialog = $('group-directory');
  const directoryField = $('group-directory-field');
  const icon = (image, label) => h('button', { class: iconClass, type: 'button', 'aria-label': label, title: label }, svg(image));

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
    editing = { id: group?.id, color };
    const label = renderSidebar(true);
    const field = inlineRename(h, label, {
      value: group?.name ?? '', maxLength: 40, name: t(group ? 'terminal.groupRename' : 'terminal.groupCreate'),
      saveOnBlur: false,
      submit(value) {
        const name = value.trim();
        if (name && name !== group?.name) run(name);
      },
      done() {
        editing = undefined;
        renderSidebar(true);
        if (group) {
          [...sidebarList.querySelectorAll('section')].find((section) => section.dataset.group === group.id)
            ?.querySelector('.group-sidebar-header .more')?.focus({ preventScroll: true });
        } else {
          $('group-create').focus({ preventScroll: true });
        }
      },
    });
    label.scrollIntoView({ block: 'nearest' });
    field.focus({ preventScroll: true });
    field.select();
  }

  function sidebarActions() {
    return groupActions({ h, t, groups, edit: editGroup, open,
      input: editName, directory: editDirectory,
      confirm: (title, label, run) => ask(title, '', label, run, true),
    });
  }

  function withMenu(surface, key, name, items) {
    const button = icon(ICONS.more, t('terminal.groupMenu', { name }));
    button.classList.add('more');
    const anchored = dropdown(key, button, items, menuOptions);
    const point = dropdown(key, null, items, menuOptions);
    surface.append(anchored.el, point.el);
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
    const dot = h('span', { class: `dot ${row.tone}`, 'aria-hidden': 'true' });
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

  function groupHeader(group, rows, alerts, actions, bodyId, expanded, current) {
    const { id, name } = group;
    const header = h('div', { class: 'group-sidebar-header', 'aria-current': current ? 'true' : null },
      groupToggle(h, svg(ICONS.chevron), { bodyId, name, expanded, size: 'inline', toggle: () => {
        const prefs = preferences();
        prefs.expandedGroups = expanded ? prefs.expandedGroups.filter((groupId) => groupId !== id) : [...prefs.expandedGroups, id];
        renderSidebar(true);
        save();
      } }),
      group.kind === 'custom' ? groupMark(h, group.color) : null,
      h('span', { class: 'group-sidebar-name', title: group.directory ?? name }, h('bdi', {}, name)));
    if (editing?.id === group.id) return header;
    header.append(h('span', { class: 'group-sidebar-count' }, memberCount(t, rows.length)),
      ...(alerts ? [h('span', { class: 'warn group-sidebar-alerts' }, '· ', alertCount(t, alerts))] : []));
    const add = icon(ICONS.plus, t('terminal.groupNewTerminal'));
    add.onclick = () => actions.open(group.id);
    header.append(h('div', { class: 'group-sidebar-add' }, add));
    return withMenu(header, `sidebar-group:${group.id}`, name, actions.section(group));
  }

  function toggleSidebar() {
    const prefs = preferences();
    prefs.groupsExpanded = !sidebarExpanded(prefs.groupsExpanded, wideSidebar.matches);
    renderSidebar(true);
    save();
  }

  function flushSidebar() {
    queueMicrotask(() => { if (sidebarPending) renderSidebar(); });
  }

  sidebarList.addEventListener('focusout', flushSidebar);
  sidebarList.addEventListener('toggle', flushSidebar, true);

  function renderSidebar(force = false) {
    const prefs = preferences();
    clearTimeout(groupTimer);
    const sidebar = $('group-sidebar');
    sidebar.hidden = !rows || !groups || !prefs;
    if (sidebar.hidden) {
      sidebarPending = false;
      editing = undefined;
      return;
    }
    const expanded = sidebarExpanded(prefs.groupsExpanded, wideSidebar.matches);
    if (!expanded) editing = undefined;
    sidebar.classList.toggle('sidebar-compact', !expanded);
    const toggle = $('group-toggle');
    toggle.replaceChildren(svg(ICONS.chevron));
    toggle.setAttribute('aria-expanded', String(expanded));
    $('group-create').disabled = !!groupRequest;
    $('group-create').title = t('terminal.groupCreate');
    $('group-warning').hidden = !groupFailed || !expanded;
    $('group-warning').textContent = groupFailed ? t('terminal.groupFailed') : '';
    const now = Date.now() / 1000;
    const presented = rows.map((row) => ({
      ...row, ...terminalProgress(row, t, now), label: title(row), inUse: row.attached && !row.here,
    }));
    const { ungrouped, sections } = groupSections(groups, presented);
    const next = Math.min(...presented.map((row) => row.recentUntil ?? Infinity));
    if (Number.isFinite(next)) groupTimer = setTimeout(renderSidebar, (next - now) * 1000);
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
      const bodyId = `group-sidebar-section-${group.id}`;
      const open = !expanded || prefs.expandedGroups.includes(group.id);
      const current = !open && rows.some((row) => row.id === selected);
      const members = open ? rows.map((row) => terminalRow(row, group, actions, expanded, selected, visible)) : [];
      return h('section', { 'data-group': group.id, 'data-color': group.color,
        class: group.kind === 'custom' ? 'terminal-group-mark' : null },
      expanded ? groupHeader(group, rows, alerts, actions, bodyId, open, current) : null,
      expanded ? h('div', { id: bodyId, hidden: !open }, members) : members);
    });
    const newHeader = editing && editing.id === undefined ? h('div', { class: 'group-sidebar-header' },
      groupMark(h, editing.color), h('span', { class: 'group-sidebar-name' })) : null;
    sidebarList.replaceChildren(...looseRows, ...(newHeader ? [newHeader] : []), ...content);
    return newHeader?.lastElementChild ?? content.find((section) => section.dataset.group === editing?.id)
      ?.querySelector('.group-sidebar-name');
  }

  $('group-toggle').onclick = toggleSidebar;
  $('group-create').replaceChildren(svg(ICONS.plus));
  $('group-create').onclick = () => sidebarActions().create();
  wideSidebar.addEventListener('change', () => renderSidebar());

  return {
    get dialogOpen() { return directoryDialog.open; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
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
