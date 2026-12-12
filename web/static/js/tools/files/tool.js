// The files tool: what the computers hold, their drives in one table (all of them or the one chosen), or a folder of one.
import { h, svg } from '../../core/dom.js';
import { cell, tableColumns } from '../../ui/columns.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { currentLang, fmtSize, numberText, t } from '../../core/i18n.js';
import { computerState } from '../../ui/computer-status.js';
import { busy } from '../../session/workspace-state.js';
import { usageBar, usageLevel } from '../../ui/vitals.js';
import { toolNotice } from '../../frames/workspace/notice.js';
import { listedPlaces, placeIcon, placeName, placeOf, usedPercent } from './places.js';
import { toolName } from '../../frames/workspace/tools.js';
import { displayName } from '../../models/file-listing.js';
import { singleView } from '../../frames/workspace/view-frame.js';
import { listFilter } from '../../frames/workspace/list-filter.js';
import { pendingPicture } from '../../ui/waiting.js';
import { rowState } from '../../frames/workspace/sidebar.js';

export function filesTool({ source, area, files, go, problem, changed, isPortrait, computerName }) {
  // The drives are one table, a computer's folders one view: each one card (view-frame.js).
  const table = h('div', { class: 'drives-table', role: 'table', 'aria-label': t('files.label') });
  const drives = singleView(), folders = singleView(), slot = folders.card;
  drives.card.append(table);
  area.append(drives.el, folders.el);
  // `shown`: the computer whose folder is open; `chosen`: the one the table is narrowed to, or null for all.
  let sort = { by: 'name', direction: 'asc' }, shown, chosen = null, asked, entry, visible = false, drawn;
  const column = (id, label, width, options) => ({ id, label: () => t(label), width, min: 64, fixed: true, ...options });
  const columns = tableColumns({ key: 'deskway.drives.columns', table, sort: () => sort, onSort(next) { sort = next; drawn = undefined; drawDrives(); },
    columns: [
      // The space first, then what kind of drive it is. Name and use share what the measured columns leave, 4 to 6.
      column('name', 'files.sort.name', 0, { min: 140, grows: 4, sortable: true }),
      column('used', 'files.column.used', 0, { min: 160, grows: 6, sortable: true }),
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
    const computers = source.computers.filter(({ id }) => (chosen ? id === chosen : filter.shows(id))).map((computer) => {
      const off = computer.status.state === 'ready' ? '' : computerState(computer.status, computer);
      const coming = busy(computer.status) || (!off && !access(computer.id)?.files.places);
      const by = value[sort.by], turn = sort.direction === 'asc' ? 1 : -1;
      const drives = off ? [] : placesOf(computer.id).filter(({ kind }) => kind === 'drive')
        .sort((a, b) => turn * (sort.by === 'name' ? by(a).localeCompare(by(b)) : by(a) - by(b)));
      return { computer, off, coming, drives };
    });
    const key = JSON.stringify([currentLang(), computers.map(({ computer, off, coming, drives }) => [computer.id, computer.name, computer.os, off, coming, drives, rowState(computer).key])]);
    if (key === drawn) return;
    drawn = key;
    // Each computer's heading says how it is reached, as its row in the sidebar does (frames/workspace/sidebar.js). One
    // that is away keeps one row saying its drives come once it is reached; one still coming, that they are on the way
    // (ui/waiting.js, an item's value not there yet): its place in the table never changes.
    body.replaceChildren(...computers.map(({ computer, off, coming, drives }) => h('section', { 'data-computer': computer.id, 'data-off': off && !coming ? '' : null },
      h('h3', { class: 'tool-page-heading' }, svg(computerIcon(computer)), h('bdi', {}, computer.name),
        h('small', {}, rowState(computer).node())),
      coming ? h('div', { class: 'drive-row drive-away drive-coming', role: 'row' }, pendingPicture(t('common.loading')))
        : off ? h('div', { class: 'drive-row drive-away drive-coming', role: 'row' }, h('span', { class: 'drives-away' }, t('files.drivesAway')))
        : drives.map((drive) => driveRow(computer, drive)))));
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

  // A computer chosen in Files shows its drives. A folder shows when one is asked for, or when Files is opened on the
  // computer from elsewhere (its page, its card, a terminal), where the view goes back to the folder it showed last.
  // Otherwise (back to Files, the workspace shown again) it keeps what it showed on that computer.
  function show(computer, at, move) {
    visible = true;
    const folder = move?.type === 'computer' ? false : at || (move?.type === 'open' && move.tool === 'files') || shown === computer;
    const next = computer && folder ? computer : undefined;
    if (next !== shown) leave();
    shown = next;
    chosen = computer ?? null;
    drawn = undefined;
    asked = at && JSON.stringify(at) !== JSON.stringify(entry?.files.path) ? at : undefined;
    refresh();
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
    // The folder asked for goes to the view once there is one (before it shows, so it lists that one first).
    const placing = next && !entry;
    if (placing) entry = next;
    if (entry && asked) { entry.files.want(asked); asked = undefined; }
    if (placing) {
      entry.files.dock(true);
      files.put(entry, slot);
    }
    slot.querySelector('.empty[data-over]')?.remove();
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
      if (!shown) return chosen ? { title: computerName(chosen), back: true } : { title: toolName('files'), filter };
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
