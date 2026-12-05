// Shared presentation and menu actions for the controller and local shell window.
export const groupColors = Object.freeze(['blue', 'teal', 'green', 'amber', 'rose', 'violet']);

export const groupName = (group, t) => group.kind === 'other' ? t('terminal.groupOther') : group.name;
export const memberCount = (t, count) => t(count === 1 ? 'terminal.groupCount.one' : 'terminal.groupCount.other', { count });
export const alertCount = (t, count) => t(count === 1 ? 'terminal.groupAlerts.one' : 'terminal.groupAlerts.other', { count });

export function terminalProgress(row, t, now) {
  const progress = row.status;
  const alert = !!(row.bell || row.notice);
  const recentUntil = row.last_output && row.last_output + 60 > now ? row.last_output + 60 : undefined;
  return {
    tone: { working: 'working', waiting: 'warn', done: 'ok' }[progress?.state] ?? (alert ? 'warn' : recentUntil ? 'ok' : ''),
    alert: alert || progress?.state === 'waiting',
    detail: progress ? `${progress.plugin} · ${t('terminal.groupStatus.' + progress.state)}` : undefined,
    recentUntil: progress || alert ? undefined : recentUntil,
  };
}

export function groupSections(groups, rows) {
  const byId = new Map(groups.map((group) => [group.id, []]));
  for (const row of rows) (byId.get(row.group) ?? byId.get('other'))?.push(row);
  return groups.map((group) => {
    const rows = byId.get(group.id);
    return { group, rows, alerts: rows.filter((row) => row.alert).length };
  });
}

export function sectionCommands(group, groups, t, actions) {
  if (group.kind === 'other') return [];
  const commands = [[t('terminal.groupNewTerminal'), () => actions.open(group.id)]];
  if (group.kind === 'workspace' && groups.some((item) => item.kind === 'custom')) {
    commands.push([t('terminal.groupJoin'), () => actions.move({ workspace: group.id })]);
  }
  if (group.kind === 'custom') {
    commands.push(
      [t('terminal.groupRename'), () => actions.name(group)],
      [t('terminal.groupColor'), () => actions.color(group)],
      [t('terminal.groupDirectory'), () => actions.directory(group)],
      [t('terminal.groupDelete'), () => actions.remove(group)],
    );
  }
  return commands;
}

export function rowCommands(row, group, t, actions) {
  const commands = [[t('terminal.groupMove'), () => actions.move({ terminal: row.id }, group?.id)]];
  if (group?.kind === 'custom') commands.push([t('terminal.groupUnassign'), () => actions.edit({ kind: 'unassign', terminal: row.id })]);
  return commands;
}

export function groupActions({ t, groups, edit, open, input, choose, directory, confirm }) {
  const create = (terminal) => input(t('terminal.groupCreate'), '', (name) => edit({ kind: 'create', color: groupColors[0], name, terminal }));
  return {
    edit, open, create,
    name: (group) => input(t('terminal.groupRename'), group.name, (name) => edit({ kind: 'update', id: group.id, name })),
    color: (group) => choose(t('terminal.groupColor'), groupColors.map((color) => [
      t('terminal.groupColor.' + color), () => edit({ kind: 'update', id: group.id, color }), color,
    ])),
    directory: (group) => directory(group, (directory) => edit({ kind: 'update', id: group.id, directory })),
    remove: (group) => confirm(t('terminal.groupDeleteTitle', { name: group.name }), t('terminal.groupDelete'),
      () => edit({ kind: 'delete', id: group.id })),
    move: (member, current) => choose(t(member.workspace ? 'terminal.groupJoin' : 'terminal.groupMove'), [
      ...groups.filter((group) => group.kind === 'custom' && group.id !== current).map((group) => [
        group.name, () => edit({ kind: 'assign', id: group.id, ...member }), group.color,
      ]),
      ...(member.terminal === undefined ? [] : [[t('terminal.groupCreate'), () => create(member.terminal)]]),
    ]),
  };
}
