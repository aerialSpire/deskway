// A read-only inventory. Rendering cards never attaches to the host's terminals.
import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { computerRows } from '../../ui/computer-row.js';
import { keyedViews } from '../../ui/dom-update.js';
import { groupSections } from '../../ui/terminal/terminal-groups.js';
import { setView } from '../../frames/workspace/view-frame.js';

export function terminalOverview({ source, filter, area, cards, select, drag }) {
  const list = setView('session-overview');
  area.append(list);
  const items = keyedViews(id => cards.item(id, { onSelect: select, onPointerDown: event => drag(event, id) }));
  const draw = computerRows(list, (_, groups) => groups.length ? groups.map(({ group, rows }) =>
    h('section', {}, h('h4', {}, group.name),
      h('div', { class: 'session-grid' }, rows.map(row => row.el)))) : [h('p', { class: 'side-none' }, t('terminal.empty'))]);

  function refresh() {
    const rows = cards.describe(source.rows.filter(row => row.group !== undefined && filter.shows(row.computer)));
    const views = items(rows.map(row => row.id));
    for (const row of rows) views.get(row.id).update(row, { expanded: true });
    draw(filter.shown().map(computer => {
      const groups = groupSections(source.groups.filter(group => group.computer === computer.id),
        rows.filter(row => row.sourceRow.computer === computer.id)).filter(group => group.rows.length);
      return { computer, content: groups.map(({ group, rows }) => ({ group, rows: rows.map(row => views.get(row.id)) })),
        fields: groups.flatMap(({ group, rows }) => [group.id, group.name, ...rows.map(row => row.id)]) };
    }));
  }
  return { show: refresh, refresh };
}
