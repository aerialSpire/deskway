import { emptyLayout, reduceLayout } from '../../ui/terminal/shell/layout.js';
import { terminalIdentity } from '../../models/terminal-ids.js';

// The terminal used last among those nobody else holds.
export function latestTerminal(rows) {
  const recent = (row) => Math.max(row.left ?? 0, row.last_output ?? 0, row.since ?? 0);
  return rows.filter(({ attached, away }) => !attached && !away)
    .reduce((best, row) => !best || recent(row) > recent(best) ? row : best, null);
}

export function firstLayout(rows) {
  const row = latestTerminal(rows);
  return row ? reduceLayout(emptyLayout(), { type: 'open', id: row.id }) : emptyLayout();
}

// A locked computer is a target only when it is named: its pane asks for the password first.
export function terminalTargets({ computer, group, scope, computers }) {
  const named = group == null ? computer : terminalIdentity(group)?.computer;
  const target = group == null ? computer ?? scope : named;
  return computers.filter(({ id, status }) => (status.state === 'ready' || (status.state === 'locked' && id === named)) &&
    ((group == null && target == null) || target === id));
}

// The terminals of every computer. With one computer chosen the others keep their row, without what they run.
export function sidebarScope(scope, computers, rows, groups) {
  return computers.map(({ id }) => {
    const own = scope == null || id === scope;
    return { id, rows: own ? rows.filter((row) => row.computer === id) : [], groups: own ? groups.filter((group) => group.computer === id) : [] };
  });
}
