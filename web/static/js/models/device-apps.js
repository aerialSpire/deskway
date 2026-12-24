// A device's apps as rows, from what app_list and windows answer. A phone names an app by its package or bundle id in
// everything asked about it. A computer opens an app by its listed name, and quits a program by its process, which only
// its open windows tell: those programs are rows of their own. Pure.
//
// Public surface: appSections(d, { apps, windows }), matchesApp(row, words).
import { isComputer } from './device-kind.js';
import { offersOperation } from './device-tools.js';

const byName = (a, b) => a.name.localeCompare(b.name);

export function appSections(d, { apps, windows }) {
  const can = (name, operation) => offersOperation(d, name) ? operation : undefined;
  if (isComputer(d)) {
    const programs = new Map();
    for (const { app, pid, title } of windows) {
      const program = programs.get(pid) ?? { key: `pid:${pid}`, name: app, titles: [], quit: can('app_quit', { op: 'app_quit', pid }) };
      if (title) program.titles.push(title);
      programs.set(pid, program);
    }
    return {
      running: [...programs.values()].map(({ titles, ...program }) => ({ ...program, detail: titles.join(' · ') })).sort(byName),
      installed: apps.map(({ name, path }) => ({ key: path, name, open: can('app_open', { op: 'app_open', name }) })).sort(byName),
    };
  }
  return { running: [], installed: apps.map(({ name, path }) => ({ key: path, name, detail: path,
    open: can('app_open', { op: 'app_open', name: path }), quit: can('app_quit', { op: 'app_quit', name: path }),
    uninstall: can('app_uninstall', { op: 'app_uninstall', app: path }) })).sort(byName) };
}

export const matchesApp = ({ name, detail = '' }, words) => `${name}\n${detail}`.toLowerCase().includes(words.trim().toLowerCase());
