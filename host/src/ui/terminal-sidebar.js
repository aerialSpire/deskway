import { h as groupElement } from './js/dom.js';
import { Control } from './js/proto.js';
import { closeDropdown, dropdown, moreButton } from './js/views/menu.js';
import { showDialog } from './js/confirmation.js';
import { alertCount, groupName, groupSections, groupActions, memberCount, rowCommands, sectionCommands, terminalProgress } from '../../../web/static/js/terminal-groups.js';

const sidebarExpanded = (saved, wide) => typeof saved === 'boolean' ? saved : wide;

function sidebarSections(groups, rows, now, t, title) {
  return groupSections(groups, rows.map((row) => ({
    ...row, ...terminalProgress(row, t, now),
    label: title(row), inUse: row.attached && !row.here,
  })));
}

function groupMark(h, group) {
  return h('span', { class: 'terminal-group-mark', 'data-color': group.color, 'aria-hidden': 'true' });
}

function groupSidebar({ h, t, sections, groups, actions, selected, select, drag, menu, expanded, toggle }) {
  return sections.map(({ group, rows, alerts }) => {
    const name = groupName(group, t);
    const commands = sectionCommands(group, groups, t, actions);
    const header = expanded
      ? h('div', { class: 'group-sidebar-header', title: group.directory }, groupMark(h, group), h('bdi', {}, name),
        h('small', {}, memberCount(t, rows.length)),
        alerts ? h('small', { class: 'warn' }, alertCount(t, alerts)) : null,
        commands.length ? menu(`sidebar-group:${group.id}`, name, commands).el : null)
      : h('button', { class: 'btn compact icon group-sidebar-icon', type: 'button', title: name,
        'aria-label': name, onclick: () => toggle(group.id) }, groupMark(h, group));
    return h('section', { 'data-group': group.id }, header, expanded ? rows.map((row) => {
      const rowMenu = menu(`sidebar-row:${row.id}`, t('terminal.window_tab', row), rowCommands(row, group, t, actions));
      const title = [row.label, row.detail, row.notice?.text, row.inUse && t('terminal.groupInUse')].filter(Boolean).join(' · ');
      const button = h('button', { class: 'btn text compact group-sidebar-terminal', type: 'button', title,
        'aria-current': selected === row.id ? 'true' : null, 'data-group-terminal': row.id,
        onclick: () => select(row), onpointerdown: (event) => drag(event, row.id),
        oncontextmenu: (event) => { event.preventDefault(); rowMenu.open(); } },
      h('span', { class: `dot ${row.tone}`, 'aria-hidden': 'true' }),
      h('b', {}, t('terminal.window_tab', row)), h('bdi', {}, row.label),
      row.inUse ? h('small', { class: 'warn' }, t('terminal.groupInUse')) : null);
      return h('div', { class: 'group-sidebar-row' }, button, rowMenu.el);
    }) : null);
  });
}

export function terminalSidebar({ $, h, t, send, nextLink, hitRegions, ask, save, preferences, title, focusedId, open, select, drag }) {
  let rows, groups, groupRequest, groupFailed = false, groupTimer, sidebarPending = false;
  const wideSidebar = matchMedia('(min-width: 900px)');
  const groupDialog = $('group-dialog');

  function groupDialogBody(title, body, submit) {
    closeDropdown();
    $('group-dialog-title').textContent = title;
    $('group-dialog-content').replaceChildren(body);
    $('group-dialog-cancel').textContent = t('common.cancel');
    $('group-dialog-cancel').onclick = () => groupDialog.close();
    $('group-dialog-save').textContent = t('common.save');
    $('group-dialog-save').hidden = !submit;
    $('group-dialog-error').hidden = true;
    $('group-dialog-form').onsubmit = (event) => {
      event.preventDefault();
      if (submit?.()) groupDialog.close();
    };
    showDialog(groupDialog);
    hitRegions();
  }

  groupDialog.addEventListener('close', () => hitRegions());

  function groupField(title, value, run, isName) {
    const field = h('input', { class: 'input', value, type: 'text', 'aria-label': title });
    groupDialogBody(title, field, () => {
      const text = field.value.trim();
      if (isName && (!text || [...text].length > 40)) {
        $('group-dialog-error').textContent = t('terminal.groupNameInvalid');
        $('group-dialog-error').hidden = false;
        return false;
      }
      run(text);
      return true;
    });
    field.select();
  }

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

  function sidebarActions() {
    return groupActions({ t, groups, edit: editGroup, open,
      input: (title, value, run) => groupField(title, value, run, true),
      directory: (group, run) => groupField(t('terminal.groupDirectory'), group.directory ?? '', run, false),
      choose: (title, choices) => groupDialogBody(title, h('div', { class: 'group-dialog-choices' },
        choices.map(([label, run, color]) => groupElement('button', { class: 'btn compact', type: 'button', onclick: () => {
          groupDialog.close();
          run();
        } }, color && groupMark(h, { color }), label)))),
      confirm: (title, label, run) => ask(title, '', label, run),
    });
  }

  function toggleSidebar(group) {
    const prefs = preferences();
    prefs.groupsExpanded = group ? true : !sidebarExpanded(prefs.groupsExpanded, wideSidebar.matches);
    renderSidebar();
    save();
    if (group) [...$('group-sidebar-list').children].find((section) => section.dataset.group === group)?.scrollIntoView({ block: 'nearest' });
  }

  const sidebarList = $('group-sidebar-list');

  function flushSidebar() {
    queueMicrotask(() => { if (sidebarPending) renderSidebar(); });
  }

  sidebarList.addEventListener('focusout', flushSidebar);
  sidebarList.addEventListener('toggle', flushSidebar, true);

  function renderSidebar() {
    const prefs = preferences();
    clearTimeout(groupTimer);
    $('group-sidebar').hidden = !rows || !groups || !prefs;
    if ($('group-sidebar').hidden) { sidebarPending = false; return; }
    const expanded = sidebarExpanded(prefs.groupsExpanded, wideSidebar.matches);
    $('group-sidebar').classList.toggle('sidebar-compact', !expanded);
    $('group-sidebar').setAttribute('aria-label', t('terminal.groupSidebar'));
    $('group-toggle').textContent = expanded ? '«' : '»';
    $('group-toggle').setAttribute('aria-label', t('terminal.groupSidebar'));
    $('group-toggle').setAttribute('aria-expanded', String(expanded));
    $('group-create').hidden = !expanded;
    $('group-create').disabled = !!groupRequest;
    $('group-create').setAttribute('aria-label', t('terminal.groupCreate'));
    $('group-warning').hidden = !groupFailed || !expanded;
    $('group-warning').textContent = groupFailed ? t('terminal.groupFailed') : '';
    const now = Date.now() / 1000;
    const sections = sidebarSections(groups, rows, now, t, title);
    const next = Math.min(...sections.flatMap(({ rows }) => rows.map((row) => row.recentUntil ?? Infinity)));
    if (Number.isFinite(next)) groupTimer = setTimeout(renderSidebar, (next - now) * 1000);
    if (sidebarList.querySelector('[role="menu"]:not([hidden]), .group-sidebar-row :focus')) {
      sidebarPending = true;
      return;
    }
    sidebarPending = false;
    sidebarList.replaceChildren(...groupSidebar({ h: groupElement, t, groups, sections, expanded, actions: sidebarActions(),
      selected: focusedId(), select, drag, toggle: toggleSidebar,
      menu: (key, name, commands) => dropdown(key, moreButton(t('terminal.groupMenu', { name })),
        (item) => commands.map(([label, run]) => item(label, run)), { floating: 'top-layer', className: 'host-menu' }),
    }));
  }

  $('group-toggle').onclick = () => toggleSidebar();
  $('group-create').onclick = () => sidebarActions().create();
  wideSidebar.addEventListener('change', renderSidebar);

  return {
    get dialogOpen() { return groupDialog.open; },
    setStatus(list, definitions) { rows = list; groups = definitions; },
    render: renderSidebar,
    heading(label, id) {
      const group = groups?.find((group) => group.id === id);
      label.hidden = !group;
      if (group) {
        label.replaceChildren(groupMark(h, group), h('bdi', {}, groupName(group, t)));
        label.title = group.directory ?? groupName(group, t);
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
