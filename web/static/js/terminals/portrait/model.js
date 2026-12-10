import { groupSections } from '../../terminal-groups.js';

export const activityState = (row) => row.status?.state === 'waiting' || row.bell
  ? 'waiting' : row.status?.state ?? 'idle';

export function portraitSections({ computers, rows, groups, computer, status, query, activity }) {
  const search = query.trim().toLocaleLowerCase();
  return computers.filter(({ id }) => !computer || id === computer).flatMap((host) => {
    const own = rows.filter((row) => row.computer === host.id);
    const matches = (value) => value?.toLocaleLowerCase().includes(search);
    const hostMatches = !search || matches(host.name);
    const filtered = own.filter((row) => {
      const state = activityState(row);
      return (!activity || state !== 'idle') && (!status || state === status) &&
        (hostMatches || [row.custom_name, row.title, row.shell, row.cwd].some(matches));
    });
    if (!filtered.length && (activity || status || !hostMatches)) return [];
    const { sections, ungrouped } = groupSections(groups.filter(({ computer }) => computer === host.id), filtered);
    return [{ host, sections: sections.filter(({ rows }) => rows.length || (!activity && !status && !search)),
      ungrouped, empty: !own.length }];
  });
}

export function backStep({ menu, keyboard, files, page, searching }) {
  if (menu) return 'menu';
  if (keyboard) return 'keyboard';
  if (files) return 'files';
  if (page === 'overview' || page === 'terminal') return page;
  if (searching) return 'search';
  return page === 'activity' ? 'activity' : 'computers';
}
