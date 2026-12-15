import { groupSections, terminalStatus, terminalStatusSections } from '../../../ui/terminal/terminal-groups.js';
import { needsAttention } from '../../ai/attention.js';
import { sidebarScope } from '../layout.js';

export function portraitSections({ computers, rows, groups, status, query, byStatus }) {
  const search = query.trim().toLocaleLowerCase();
  const matches = (value) => value?.toLocaleLowerCase().includes(search);
  const hosts = sidebarScope(computers, rows, groups).flatMap(({ host, rows: own, groups }) => {
    const hostMatches = !search || matches(host.name);
    const filtered = own.filter((row) => (status === 'attention' ? needsAttention(row) : !status || terminalStatus(row) === status) &&
      (hostMatches || [row.custom_name, row.title, row.shell, row.cwd].some(matches)));
    if (!filtered.length && (byStatus || status || !hostMatches)) return [];
    return [{ host, groups, filtered, empty: !own.length }];
  });
  if (byStatus) return terminalStatusSections(hosts.flatMap(({ filtered }) => filtered));
  return hosts.map(({ host, groups, filtered, empty }) => {
    const sections = groupSections(groups, filtered);
    return { host, sections: sections.filter(({ rows }) => rows.length || (!status && !search)), empty };
  });
}

export function backStep({ menu, keyboard, files, page, searching }) {
  if (menu) return 'menu';
  if (keyboard) return 'keyboard';
  if (files) return 'files';
  if (page === 'overview' || page === 'terminal') return page;
  if (searching) return 'search';
  return 'computers';
}
