import { inlineWait, loadingText, PENDING } from '../../ui/waiting.js';
import { contextActions } from '../../ui/hold-menu.js';
// The files tool: what the computers hold, their places (all of them or the one chosen), or a folder of one.
import { h, svg } from '../../core/dom.js';
import { cell, tableColumns } from '../../ui/columns.js';
import { entryOpen, iconButton, ICONS } from '../../ui/controls.js';
import { fmtSize, numberText, t } from '../../core/i18n.js';
import { computerRows } from '../../ui/computer-row.js';
import { busy } from '../../session/workspace-state.js';
import { usageBar, usageLevel } from '../../ui/vitals.js';
import { toolNotice } from '../../frames/workspace/notice.js';
import { listedPlaces, placeIcon, placeName, placeOf, usedPercent } from './places.js';
import { toolName } from '../../frames/workspace/tools.js';
import { recentFolders } from '../../models/recent-folders.js';
import { displayName, pathText } from '../../models/file-listing.js';
import { setView, singleView } from '../../frames/workspace/view-frame.js';

export function filesTool({ source, filter, area, files, go, problem, changed, computerName, onPath, selection }) {
  const table = setView('drives-table drives');
  const directory = onPath ? files.directory(onPath, selection) : files;
  const folders = singleView(), slot = folders.card;
  const notice = toolNotice(slot);
  area.append(table, folders.el);
  // `shown`: the computer whose folder is open; `chosen`: the one the table is narrowed to, or null for all.
  let sort = { by: 'name', direction: 'asc' }, shown, chosen = null, asked, entry, visible = false;
  const column = (id, label, width, options) => ({ id, label: () => t(label), width, min: 64, fixed: true, ...options });
  const columns = tableColumns({ key: 'deskway.drives.columns', table, sort: () => sort, onSort(next) { sort = next; drawDrives(); },
    columns: [
      // The space first, then what kind of drive it is. Name and use share what the measured columns leave, 4 to 6.
      column('name', 'files.sort.name', 0, { min: 140, grows: 4, sortable: true }),
      column('used', 'files.column.used', 0, { min: 160, grows: 6, sortable: true }),
      column('total', 'files.column.total', 100, { numeric: true, sortable: true }),
      column('free', 'files.column.free', 100, { numeric: true, sortable: true }),
      column('type', 'files.column.type', 110), column('system', 'files.column.system', 100),
    ] });
  const access = (id) => source.link(id)?.status.state === 'ready' ? files.access(id) : undefined;
  const openPlace = (computer, at) => go({ type: 'open', tool: 'files', computer: computer.id, at });
  const placesOf = (id) => listedPlaces(access(id)?.files.places);
  const history = new Map();
  const value = { name: placeName, free: ({ volume }) => volume?.free ?? -1, total: ({ volume }) => volume?.total ?? -1, used: ({ volume }) => usedPercent(volume) ?? -1 };

  // Both scopes use the same groups. The first heading hosts the shared comparison switch.
  let first, comparing = false;
  const compare = iconButton(ICONS.compactRows, { size: 'compact', class: 'drive-compare',
    onclick() { comparing = !comparing; drawDrives(); } });
  const driveSections = computerRows(table, (computer, { coming, drives, places, recent }) => {
    const rows = drives.length ? drives.map(drive => driveRow(computer, drive)) : [driveRow(computer, null, coming)];
    if (comparing) return rows;
    const grid = h('div', { class: 'drive-grid' }, rows, places.map(place => shortcut(computer, place)));
    if (!recent.length) return [grid];
    return [grid, h('div', { class: 'place-section' }, h('h4', {}, t('files.recent')),
      h('div', { class: 'place-grid' }, recent.map(place => shortcut(computer, place))))];
  }, { tag: computer => computer.id === first ? compare : null });

  function shortcut(computer, place) {
    const { path } = place;
    const location = pathText(path, computer.os);
    const button = h('button', { class: 'place-card place-shortcut', type: 'button', 'data-keyboard-focus': true,
      title: location, onclick: () => openPlace(computer, path) },
      svg(ICONS.folder), h('span', {}, h('bdi', {}, place.name ?? placeName(place)),
        h('small', {}, h('bdi', {}, location))), svg(ICONS.forward));
    return contextActions(button, item => placeItems(item, computer, path));
  }

  function drawDrives() {
    const computers = filter.shown().filter(({ id }) => !chosen || id === chosen).map((computer) => {
      const off = computer.status.state !== 'ready';
      const coming = busy(computer.status) || (!off && !access(computer.id)?.files.places);
      const by = value[sort.by], turn = sort.direction === 'asc' ? 1 : -1;
      const locations = off ? [] : placesOf(computer.id);
      const places = locations.filter(place => place.kind !== 'drive');
      if (!history.has(computer.id)) history.set(computer.id, recentFolders([computer]));
      const known = new Set(locations.map(place => JSON.stringify(place.path)));
      const recent = !off && !coming ? history.get(computer.id).filter(folder => !known.has(JSON.stringify(folder.path))) : [];
      const drives = locations.filter(({ kind }) => kind === 'drive')
        .sort((a, b) => turn * (sort.by === 'name' ? by(a).localeCompare(by(b)) : by(a) - by(b)));
      return { computer, off: off && !coming, content: { coming, drives, places, recent },
        fields: [comparing, computer.os, off, coming, JSON.stringify(places), JSON.stringify(recent), ...drives.flatMap(({ path, volume }) =>
          [path.join('/'), volume?.name, volume?.label, volume?.kind, volume?.system, volume?.free, volume?.total])] };
    });
    files.overview(computers.map(({ computer }) => computer.id), area);
    first = computers[0]?.computer.id;
    compare.title = compare.ariaLabel = t('files.compareDrives');
    compare.setAttribute('aria-pressed', String(comparing));
    table.setAttribute('aria-label', t('files.label'));
    table.setAttribute('role', comparing ? 'table' : 'region');
    driveSections(computers, comparing ? columns.head : null);
  }

  function placeItems(item, computer, path) {
    const view = access(computer.id)?.files;
    const use = async run => {
      if (!view?.ready) return;
      try {
        const { dir } = await view.page({ path, sort: view.sort, hidden: view.hidden });
        if (dir && view.ready) await run(dir);
      } catch { view.showNotice(t('files.pathUnavailable')); }
    };
    return [
      item(t('files.open'), () => openPlace(computer, path)),
      view?.terminals && item(t('files.terminalHere'), () => use(dir => view.withPath(dir, null, view.terminals.openIn))),
      view && item(t('files.copyPath'), () => use(dir => view.commands.copyPath(dir, null))),
    ];
  }

  function driveRow(computer, drive, coming) {
    const volume = drive?.volume ?? {}, percent = usedPercent(volume);
    const missing = drive ? '' : PENDING;
    const space = volume.free === undefined ? missing : t('files.freeOf', { free: fmtSize(volume.free), total: fmtSize(volume.total ?? 0) });
    const name = drive
      ? entryOpen(placeName(drive), () => openPlace(computer, drive.path))
      : h('span', { class: 'drive-placeholder' }, coming ? inlineWait(loadingText()) : t('vitals.unavailable'));
    const usage = percent === undefined ? ' unavailable' : usageLevel(percent);
    const label = h('div', { class: 'files-label' }, svg(ICONS.drive), name);
    const gauge = h('div', { class: `gauge${usage} drive-used` },
      usageBar(percent ?? null), h('span', {}, percent === undefined ? PENDING : `${numberText(percent)}%`));
    const kind = drive ? t(volume.kind ? `files.volume.${volume.kind}` : 'files.drive') : PENDING;
    const system = volume.system ?? missing;
    const row = h('div', { class: drive ? 'drive-row' : 'drive-row drive-away' });
    if (comparing) {
      row.setAttribute('role', 'row');
      label.setAttribute('role', 'cell');
      row.append(label, cell('used', gauge, { title: space }),
        cell('total', volume.total === undefined ? missing : fmtSize(volume.total), { numeric: true }),
        cell('free', volume.free === undefined ? missing : fmtSize(volume.free), { numeric: true }),
        cell('type', kind), cell('system', system));
    } else {
      row.classList.add('place-card');
      row.append(label, gauge, h('div', { class: 'files-meta' },
        h('span', {}, space), h('span', {}, kind), h('span', {}, system)));
    }
    return drive ? contextActions(row, item => placeItems(item, computer, drive.path)) : row;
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
    history.clear();
    asked = at;
    refresh();
  }

  function leave() {
    if (!entry) return;
    directory.put(entry, null);
    entry = undefined;
  }

  function refresh() {
    if (!visible) return;
    table.hidden = !!shown;
    folders.el.hidden = !shown;
    if (!shown) { drawDrives(); changed(); return; }
    const trouble = problem(shown);
    const next = trouble ? entry : directory.access(shown);
    if (entry && entry !== next) leave();
    // The folder asked for goes to the view once there is one (before it shows, so it lists that one first).
    const placing = next && !entry;
    if (placing) entry = next;
    if (entry && asked) {
      if (JSON.stringify(asked) !== JSON.stringify(entry.files.path)) entry.files.want(asked);
      asked = undefined;
    }
    if (placing) directory.put(entry, slot);
    files.overview([], area);
    notice(trouble, shown);
    changed();
  }

  return {
    show, refresh,
    relabel() { columns.draw(); if (visible && !shown) drawDrives(); },
    hide() { visible = false; files.overview([], area); leave(); },
    get path() { return entry?.files.path; },
    portrait: () => {
      if (!shown) return chosen ? { title: computerName(chosen), back: true } : { title: toolName('files'), filter };
      const path = entry?.files.path ?? [];
      return { title: path.length ? displayName(path.at(-1)) : computerName(shown), back: true, connection: true };
    },
    slot: {
      foldOnPress: true,
      items(computer) {
        if (computer.status.state !== 'ready') return [];
        const places = placesOf(computer.id);
        const current = shown === computer.id && placeOf(places, entry?.files.path);
        const view = access(computer.id)?.files;
        return places.map((place) => ({ id: JSON.stringify(place.path), name: placeName(place), icon: placeIcon(place), current: place === current,
          resource: { type: 'open', tool: 'files', computer: computer.id, at: place.path },
          press: () => openPlace(computer, place.path),
          menu: item => placeItems(item, computer, place.path),
          drop: view?.canUploadElsewhere ? (files) => void view.uploadInto(place.path, files) : undefined }));
      },
    },
    destroy() { leave(); files.overview([], area); if (onPath) directory.destroy(); },
  };
}
