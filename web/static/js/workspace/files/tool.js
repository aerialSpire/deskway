// The files tool: the folders of one computer, or the drives of all of them in one table.
import { h, svg } from '../../dom.js';
import { cell, tableColumns } from '../../ui/columns.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { currentLang, fmtSize, numberText, t } from '../../i18n.js';
import { computerState } from '../../views/computer-status.js';
import { usageBar, usageLevel } from '../../views/vitals.js';
import { toolNotice } from '../notice.js';
import { listedPlaces, placeIcon, placeName, placeOf, usedPercent } from './places.js';
import { toolName } from '../tools.js';
import { displayName } from '../../views/session/file-listing.js';
import { singleView } from '../view-frame.js';
import { listFilter } from '../list-filter.js';

export function filesTool({ source, area, files, go, problem, changed, isPortrait, computerName }) {
  // The drives are one table, a computer's folders one view: each one card (view-frame.js).
  const table = h('div', { class: 'drives-table', role: 'table', 'aria-label': t('files.label') });
  const drives = singleView(), folders = singleView(), slot = folders.card;
  drives.card.append(table);
  area.append(drives.el, folders.el);
  let sort = { by: 'name', direction: 'asc' }, shown, entry, visible = false, drawn;
  const column = (id, label, width, options) => ({ id, label: () => t(label), width, min: 64, fixed: true, ...options });
  const columns = tableColumns({ key: 'deskway.drives.columns', table, sort: () => sort, onSort(next) { sort = next; drawn = undefined; drawDrives(); },
    columns: [
      // The space first, then what kind of drive it is.
      column('name', 'files.sort.name', 0, { min: 160, grows: true, sortable: true }),
      column('used', 'files.column.used', 220, { sortable: true }),
      column('total', 'files.column.total', 100, { numeric: true, sortable: true }),
      column('free', 'files.column.free', 100, { numeric: true, sortable: true }),
      column('type', 'files.column.type', 110), column('system', 'files.column.system', 100),
    ] });
  const body = h('div', { class: 'drives', role: 'rowgroup' });
  table.append(columns.head, body);

  const access = (id) => source.link(id)?.status.state === 'ready' ? files.access(id) : undefined;
  const placesOf = (id) => listedPlaces(access(id)?.files.places);
  const value = { name: placeName, free: ({ volume }) => volume?.free ?? -1, total: ({ volume }) => volume?.total ?? -1, used: ({ volume }) => usedPercent(volume) ?? -1 };

  // The drives' list in portrait narrows to one computer without opening it: a drive or a place opens it.
  const filter = listFilter({ computers: () => source.computers, changed: () => { drawDrives(); changed(); } });

  function drawDrives() {
    const computers = source.computers.filter(({ id }) => filter.shows(id)).map((computer) => {
      const off = computer.status.state === 'ready' ? '' : computerState(computer.status, computer);
      const by = value[sort.by], turn = sort.direction === 'asc' ? 1 : -1;
      const drives = off ? [] : placesOf(computer.id).filter(({ kind }) => kind === 'drive')
        .sort((a, b) => turn * (sort.by === 'name' ? by(a).localeCompare(by(b)) : by(a) - by(b)));
      return { computer, off, drives };
    });
    const key = JSON.stringify([currentLang(), computers.map(({ computer: { id, name, os }, off, drives }) => [id, name, os, off, drives])]);
    if (key === drawn) return;
    drawn = key;
    body.replaceChildren(...computers.map(({ computer, off, drives }) => h('section', { 'data-computer': computer.id, 'data-off': off ? '' : null },
      h('h3', { class: 'tool-page-heading' }, svg(computerIcon(computer)), h('bdi', {}, computer.name), off && h('small', {}, off)),
      drives.map((drive) => driveRow(computer, drive)))));
  }

  function driveRow(computer, drive) {
    const { volume = {} } = drive, percent = usedPercent(volume);
    const space = volume.free === undefined ? '' : t('files.freeOf', { free: fmtSize(volume.free), total: fmtSize(volume.total ?? 0) });
    return h('div', { class: 'drive-row', role: 'row', 'data-cells': '' },
      h('div', { class: 'files-label', role: 'cell', 'data-column': 'name' }, svg(ICONS.drive),
        h('button', { class: 'drive-name', type: 'button', 'data-keyboard-focus': true, onclick: () => go({ type: 'open', tool: 'files', computer: computer.id, at: drive.path }) },
          h('bdi', {}, placeName(drive)))),
      cell('used', percent === undefined ? '' : h('div', { class: `gauge${usageLevel(percent)} drive-used` },
        usageBar(percent), h('span', {}, `${numberText(percent)}%`)), { title: space }),
      cell('total', volume.total === undefined ? '' : fmtSize(volume.total), { numeric: true }),
      cell('free', volume.free === undefined ? '' : fmtSize(volume.free), { numeric: true }),
      cell('type', volume.kind ? t(`files.volume.${volume.kind}`) : t('files.drive')), cell('system', volume.system ?? ''),
      h('div', { class: 'files-meta' }, space));
  }

  function show(computer, at) {
    visible = true;
    const same = computer === shown;
    shown = computer;
    if (!same) leave();
    refresh();
    const path = at && JSON.stringify(at);
    if (entry && path && path !== JSON.stringify(entry.files.path)) void files.showFolder(entry, at);
  }

  function leave() {
    if (!entry) return;
    files.put(entry, null);
    entry.files.dock(false);
    entry = undefined;
  }

  function refresh() {
    if (!visible) return;
    drives.el.hidden = !!shown;
    folders.el.hidden = !shown;
    if (!shown) { drawDrives(); return; }
    const trouble = problem(shown);
    const next = trouble ? entry : files.access(shown);
    if (entry && entry !== next) leave();
    if (next && !entry) {
      entry = next;
      entry.files.dock(true);
      files.put(entry, slot);
    }
    slot.querySelector('.tool-notice')?.remove();
    if (trouble) slot.append(toolNotice(trouble));
    changed();
  }

  return {
    show, refresh,
    hide() { visible = false; leave(); },
    middle: () => (entry && !isPortrait() ? [entry.files.breadcrumbs] : []),
    actions: () => (entry && !isPortrait() ? entry.files.tools : []),
    get path() { return entry?.files.path; },
    // Portrait: the drives are a list under the title area with its filter; a folder is a page of its own, named by
    // the folder (the computer at its top), with its search, its actions under ⋯ and how the computer is reached.
    portrait: () => {
      if (!shown) return { title: toolName('files'), filter };
      const path = entry?.files.path ?? [];
      const find = entry?.files.searchButton;
      return { title: path.length ? displayName(path.at(-1)) : computerName(shown), back: true, connection: true,
        search: find && !find.hidden ? () => find.click() : null,
        menu: entry ? (item) => entry.files.tools.flatMap((tool) => tool.matches('.dropdown') ? [tool.querySelector('button')] : [tool])
          .filter((button) => button && button !== find && !button.hidden && button.getAttribute('aria-label'))
          .map((button) => item(button.getAttribute('aria-label'), () => button.click(), { disabled: button.disabled })) : null };
    },
    slot: {
      items(computer) {
        if (computer.status.state !== 'ready') return [];
        const places = placesOf(computer.id);
        const current = shown === computer.id && placeOf(places, entry?.files.path);
        const view = access(computer.id)?.files;
        return places.map((place) => ({ id: JSON.stringify(place.path), name: placeName(place), icon: placeIcon(place), current: place === current,
          press: () => go({ type: 'open', tool: 'files', computer: computer.id, at: place.path }),
          drop: view?.canUploadElsewhere ? (files) => void view.uploadInto(place.path, files) : undefined }));
      },
    },
    destroy: leave,
  };
}
