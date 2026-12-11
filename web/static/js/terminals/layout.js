import { emptyLayout, reduceLayout } from '../ui/terminal/shell/layout.js';
import { terminalIdentity } from './terminal-ids.js';

export function firstLayout(rows) {
  const recent = (row) => Math.max(row.left ?? 0, row.last_output ?? 0, row.since ?? 0);
  const row = rows.filter(({ attached, away }) => !attached && !away)
    .reduce((best, row) => !best || recent(row) > recent(best) ? row : best, null);
  return row ? reduceLayout(emptyLayout(), { type: 'open', id: row.id }) : emptyLayout();
}

// A locked computer is a target only when it is named: its pane asks for the password first.
export function terminalTargets({ computer, group, scope, computers }) {
  const named = group == null ? computer : terminalIdentity(group)?.computer;
  const target = group == null ? computer ?? scope : named;
  return computers.filter(({ id, status }) => (status.state === 'ready' || (status.state === 'locked' && id === named)) &&
    ((group == null && target == null) || target === id));
}

export function sidebarScope(scope, computers, rows, groups) {
  return computers.filter(({ id }) => scope == null || id === scope).map(({ id }) => ({
    id, rows: rows.filter((row) => row.computer === id), groups: groups.filter((group) => group.computer === id),
  }));
}
