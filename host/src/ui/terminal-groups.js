import { alertCount, groupName, groupSections, memberCount, rowCommands, sectionCommands, terminalProgress } from '../../../web/static/js/terminal-groups.js';

export const sidebarExpanded = (saved, wide) => typeof saved === 'boolean' ? saved : wide;

export function sidebarSections(groups, rows, now, t, title) {
  return groupSections(groups, rows.map((row) => ({
    ...row, ...terminalProgress(row, t, now),
    label: title(row), inUse: row.attached && !row.here,
  })));
}

export function groupMark(h, group) {
  return h('span', { class: 'terminal-group-mark', 'data-color': group.color, 'aria-hidden': 'true' });
}

export function groupSidebar({ h, t, sections, groups, actions, selected, select, drag, menu, expanded, toggle }) {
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
