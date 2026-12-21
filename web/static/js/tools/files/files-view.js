import { entryId, entryReference, FileSelection } from './selection.js';
import { fileErrorText } from '../../models/file-error.js';
// A paged directory in the data-only session.
import { holdToOpen } from '../../ui/hold-menu.js';
import { FileCommands } from './file-commands.js';
import { fileDetails } from './file-details.js';
import { observeFiles } from './files-layout.js';
import { h, openFilePicker } from '../../core/dom.js';
import { entryIcon, entryOpen, ICONS, emptyState, notice } from '../../ui/controls.js';
import { chooseOne } from '../../ui/choice-dialog.js';
import { formDialog } from '../../ui/page-dialogs.js';
import { shownError } from '../../ui/dialogs.js';
import { store } from '../../core/env.js';
import { applyTexts, bindTexts, dateTimeText, fmtSize, numberText, t } from '../../core/i18n.js';
import { CAPS } from '../../core/proto.js';
import { scrollSideways } from '../../ui/scroll-sideways.js';
import { dropdown } from '../../ui/menu.js';
import { cell, tableColumns } from '../../ui/columns.js';
import { toolButton } from '../../ui/tool-button.js';
import { fileType } from '../../models/file-types.js';
import { crumbs, decodeName, displayName, entryActions, permissions, safeText, typedLocation } from '../../models/file-listing.js';
import { FileManager } from '../../session/file-manager.js';
import { pathSuggestions } from './path-suggestions.js';
import { FileContent } from '../../session/file-content.js';
import { FilePreview } from './file-preview.js';
import { FileActions } from './file-actions.js';
import { FileEditor } from './file-editor.js';
import { sendToComputer } from './file-relay.js';
import { carriesFiles, dropped, droppedTree, folderTargets, pickedTree } from '../../session/folder-upload.js';
import { fileButton, readPlaces } from '../../ui/folder-picker.js';
import { rememberFolder } from '../../models/recent-folders.js';
import { placeName } from './places.js';
import { toast } from '../../ui/toast.js';
import { loadingText, waitSlot } from '../../ui/waiting.js';

const toolbarMenu = (key, button, items) => dropdown(key, button, items, { keyboard: true });
const SORT_KEY = 'deskway.files.sort';
const HIDDEN_KEY = 'deskway.files.hidden';
const SORT_FIELDS = ['name', 'size', 'modified'];
const SORT_DIRECTIONS = ['asc', 'desc'];

function savedSort(fallback = { by: 'name', direction: 'asc' }) {
  const [by, direction] = (store.get(SORT_KEY) ?? '').split(':');
  return SORT_FIELDS.includes(by) && SORT_DIRECTIONS.includes(direction) ? { by, direction } : fallback;
}

export class FilesView {
  // `showDesktop` shows the computer's desktop once a file was opened there. `terminals`: { openIn(path) } starts a
  // terminal in a folder.
  constructor({ device, transfers, connected, hasCap, onControls = () => {}, onPath = () => {}, showDesktop, terminals }) {
    Object.assign(this, { device, transfers, connected, hasCap, onControls, onPath, showDesktop, terminals });
    this.entries = new FileSelection();
    this.history = [];
    this.back = toolButton({ icon: ICONS.titleBack, label: 'nav.back', class: 'files-back', disabled: true,
      onclick: () => {
        const previous = this.history.at(-1);
        if (previous) this.open(previous.path, { previous });
      } });
    this.actions = new FileActions(this);
    this.commands = new FileCommands(this);
    this.details = fileDetails(this);
    this.editor = new FileEditor(this);
    this.selection = h('div', { class: 'files-selbar', hidden: true });
    this.path = undefined;
    this.generation = 0;
    this.dirKey = `deskway.files.dir.${device.id}`;
    this.sort = savedSort();
    this.hidden = store.get(HIDDEN_KEY) === '1';
    this.notice = notice(null, { tag: 'p', hidden: true });
    this.breadcrumbs = h('nav', { class: 'files-path' });
    scrollSideways(this.breadcrumbs);
    this.picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
      if (this.picker.files.length && (!this.uploadPath || !this.transfers.ready)) toast(t('files.uploadInterrupted'));
      else if (this.picker.files.length) {
        this.transfers.uploadTree(Array.from(this.picker.files, (file) => ({
          path: this.uploadPath, stamp: this.uploadStamp, file,
        })));
      }
      this.uploadPath = this.uploadStamp = undefined;
      this.picker.value = '';
    } });
    this.refresh = toolButton({ icon: ICONS.refresh, label: 'files.refresh', onclick: () => this.open(this.path) });
    const actions = toolButton({ icon: ICONS.more, label: 'files.actions' });
    const mkdir = () => this.enqueue(() => this.nameDialog(this.path));
    this.mkdir = toolButton({ icon: ICONS.plus, label: 'files.mkdir', class: 'files-mkdir', onclick: mkdir });
    this.menu = toolbarMenu('files:bar', actions, (item, heading) => [
      item(t('files.home'), () => this.open()),
      this.listed && !this.roots && item(t('files.mkdir'), mkdir),
      this.commands.canPaste && item(t('files.paste'), () => this.commands.paste()),
      this.dir && this.terminals && item(t('files.terminalHere'), () => this.withPath(this.dir, null, this.terminals.openIn)),
      this.manager?.ready && item(t('files.showHidden'), () => {
        this.open(this.path, { hidden: !this.hidden });
      }, { checked: this.hidden }),
      this.manager?.ready && this.listed && !this.roots && heading(t('files.sort'), (item) => SORT_FIELDS.flatMap((by) => SORT_DIRECTIONS.map((direction) =>
        item(`${t(`files.sort.${by}`)} ${direction === 'asc' ? '↑' : '↓'}`, () => this.sortBy({ by, direction }),
          { checked: this.sort.by === by && this.sort.direction === direction })))),
      this.listed && !this.roots && heading(t('table.columns'), (item) => this.columns.choices(item)),
      this.dir && this.transferable(this.selectedRows()) && item(t('files.compress'), () => this.actions.zip(this.selectedRows())),
      this.content?.ready && this.transferable(this.selectedRows()) && item(t('files.send'), () => sendToComputer(this, this.selectedRows())),
    ]);
    this.menu.el.classList.add('files-menu');
    this.rows = h('div', { class: 'list plain', role: 'list' });
    this.tail = h('div', { 'aria-hidden': 'true' });
    this.empty = emptyState('');
    this.empty.setAttribute('role', 'status');
    this.list = h('div', { class: 'files-list' }, this.rows, this.tail, this.empty);
    const zoom = fileButton('100%', null);
    zoom.classList.add('files-zoom');
    let scale = 100;
    const sizes = toolbarMenu('files:zoom', zoom, (item) => [75, 90, 100, 110, 125, 150].map((size) =>
      item(size + '%', () => {
        scale = size;
        zoom.textContent = size + '%';
        this.list.style.setProperty('--file-scale', size / 100);
      }, { checked: size === scale })));
    this.bar = h('div', { class: 'files-bar' }, this.breadcrumbs, this.back, this.mkdir, this.refresh, this.details.button, sizes.el, this.menu.el);
    this.main = h('div', { class: 'files-main' }, this.list, this.details.el);
    this.el = h('section', { class: 'files-surface', hidden: true },
      this.bar, this.picker, this.notice, this.main, this.selection);
    this.columns = tableColumns({ key: 'deskway.files.columns', table: this.list, columns: this.columnsOf(device), sort: () => this.sort,
      onSort: (sort) => this.sortBy(sort) });
    // Measure the selected columns at their minimum widths even while the rows are stacked.
    const minimum = h('div', { class: 'files-minimum' });
    this.columns.head.hidden = true;
    this.list.prepend(h('div', { class: 'files-measure', 'aria-hidden': 'true' }, minimum), this.columns.head);
    this.size = observeFiles(this, minimum);
    this.breadcrumbs.addEventListener('click', event => {
      if (event.target === this.breadcrumbs && this.ready) this.pathDialog();
    });
    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) this.next();
    }, { root: this.list, rootMargin: '120px' });
    this.list.addEventListener('scroll', () => { this.entryMenu?.close(); this.folderMenu?.close(); }, { passive: true });
    this.el.addEventListener('keydown', event => this.selectionKey(event));
    this.installManagerControls();
    this.relabel = () => {
      this.el.ariaLabel = t('files.label');
      this.breadcrumbs.ariaLabel = t('files.path');
      zoom.ariaLabel = t('files.zoom');
      this.placesMenu.el.querySelector('button').textContent = t('files.places');
      this.searchInput.ariaLabel = t('files.search');
      this.searchBar.querySelector('button').textContent = t('common.close');
      if (!this.searchBar.hidden) this.searchPlaceholder();
      if (this.searchStatus) this.notice.textContent = this.searchStatus();
      this.empty.querySelector('p').textContent = t('files.empty');
      this.columns.draw();
      if (!this.el.isConnected) applyTexts(this.el);
      if (!this.footer.hidden) this.drawFooter();
      this.renderSelection();
    };
    this.relabel();
    this.bindDrop();
    this.drawPath();
    this.loading = waitSlot(this.list);
    this.loading.start();
    this.update();
  }

  // The host accepts one manager and one content channel per connection. A
  // directory shares their request queues, never their lifetime or selection.
  share(owner) {
    this.owner = owner;
    (owner.directories ??= new Set()).add(this);
    this.attachShared();
  }

  attachShared() {
    const { workspace, manager, content } = this.owner;
    this.workspace = workspace;
    this.content = content;
    if (this.manager === manager) return;
    this.manager = manager;
    if (manager?.ready) this.managerChanged();
  }

  connect(workspace) {
    if (this.manager) return;
    const channel = workspace.openFileManager();
    const manager = new FileManager(channel, () => {
      if (this.manager !== manager) return;
      const closed = channel.readyState === 'closed';
      if (closed) { this.manager = null; this.commands.pending = null; }
      this.managerChanged();
      for (const child of this.directories ?? []) {
        child.manager = this.manager;
        if (closed) child.commands.pending = null;
        child.managerChanged();
      }
      if (closed && this.workspace === workspace && this.connected()) this.connect(workspace);
    });
    this.manager = manager;
    this.workspace = workspace;
    if (!this.content) this.createContent();
    for (const child of this.directories ?? []) child.attachShared();
  }

  createContent() {
    const channel = this.workspace.openFileContent();
    const content = new FileContent(channel);
    this.content = content;
    for (const child of this.directories ?? []) child.content = content;
    channel.addEventListener('open', () => {
      if (this.content !== content) return;
      this.renderSelection();
      for (const child of this.directories ?? []) child.renderSelection();
    });
    channel.addEventListener('close', () => {
      if (this.content !== content) return;
      for (const view of [this, ...this.directories ?? []]) {
        view.content = null;
        view.preview.reset();
        view.renderSelection();
      }
    });
    return content;
  }

  async openContent() {
    if (!this.workspace || !this.manager?.ready) throw shownError('files.disconnected');
    if (this.owner) return this.owner.openContent();
    const content = this.content;
    return (content?.ready || content?.channel.readyState === 'connecting' ? content : this.createContent()).opened();
  }

  managerChanged() {
    const ready = this.manager?.ready;
    if (ready) this.loadPlaces();
    this.drawPath();
    if (!ready) {
      if (this.connected()) this.fail();
    } else if (this.started) this.open(this.takeWanted() ?? this.path, { restore: true });
    this.update();
    this.transfers.next();
    this.onControls();
  }

  searchPlaceholder() {
    this.searchInput.placeholder = t('files.searchHere', { folder: this.path.length ? displayName(this.path.at(-1)) : '/' });
  }

  installManagerControls() {
    this.preview = new FilePreview(this);
    this.footer = h('footer', { class: 'files-foot', hidden: true });
    this.searchInput = h('input', { class: 'input', type: 'search' });
    this.searchInput.addEventListener('input', () => this.searchInputChanged());
    const close = fileButton('', async () => {
      await this.open(this.path);
      this.searchButton.focus({ preventScroll: true });
    });
    close.setAttribute('data-keyboard-focus', '');
    this.searchBar = h('div', { class: 'files-search', hidden: true }, this.searchInput, close);
    this.searchButton = toolButton({ icon: ICONS.search, label: 'files.search', onclick: () => {
      this.searchBar.hidden = false;
      this.searchPlaceholder();
      this.searchInput.focus();
    } });
    this.placesMenu = toolbarMenu('files:places', fileButton('', null), (item) => [
      ...this.placeChoices().map(({ label, path }) => item(label, () => this.open(path))),
      item(t('files.enterPath'), () => this.pathDialog()),
    ]);
    this.folderPicker = h('input', { type: 'file', multiple: true, webkitdirectory: '', hidden: true, onchange: () => {
      const dir = this.folderUploadDir;
      const files = Array.from(this.folderPicker.files);
      this.folderPicker.value = '';
      if (dir && files.length) this.uploadFolder(dir, () => pickedTree(files));
    } });
    this.upload = toolButton({ icon: ICONS.upload, label: 'files.upload' });
    const uploads = (item) => [
      item(t('files.uploadFiles'), () => {
        this.uploadPath = this.path;
        this.uploadStamp = this.dir?.stamp;
        openFilePicker(this.picker);
      }),
      item(t('files.uploadFolder'), () => {
        this.folderUploadDir = this.dir;
        openFilePicker(this.folderPicker);
      }),
    ];
    const uploadMenu = toolbarMenu('files:upload', this.upload, uploads);
    this.mkdir.before(this.searchButton);
    this.refresh.before(uploadMenu.el);
    this.folderMenu = dropdown(Symbol(), null, (item, heading, separator) => [
      !this.mkdir.disabled && item(t('files.mkdir'), () => this.mkdir.click()),
      ...(!this.upload.disabled ? uploads(item) : []),
      this.commands.canPaste && item(t('files.paste'), () => this.commands.paste()),
      separator(),
      this.dir && this.terminals && item(t('files.terminalHere'), () => this.withPath(this.dir, null, this.terminals.openIn)),
      this.dir && item(t('files.copyPath'), () => this.commands.copyPath(this.dir, null)),
      separator(),
      item(t('files.refresh'), () => this.refresh.click()),
      this.entries.shown.size && item(t('terminal.select_all'), () => {
        this.entries.replace(this.entries.ids);
        this.renderSelection();
      }),
    ], { keyboard: true, compact: true, className: 'file-context' });
    this.list.tabIndex = 0;
    this.el.append(this.folderMenu.el);
    const blank = event => event.target === this.main || this.list.contains(event.target) &&
      !event.target.closest('.files-row, .table-head, button, input, .menu');
    this.main.addEventListener('click', event => { if (blank(event)) this.clearSelection(); });
    holdToOpen(this.main, this.folderMenu, { keyboard: true, touchOnly: true, allows: e => this.ready && blank(e) });
    this.el.insertBefore(this.searchBar, this.notice);
    this.el.append(this.folderPicker, this.footer, this.preview.el);
  }

  sortBy(sort) {
    this.open(this.path, { sort });
  }

  columnsOf({ os }) {
    const column = (id, label, width, options) => ({ id, label: () => t(label), width, min: 64, ...options });
    return [
      column('name', 'files.sort.name', 0, { min: 160, grows: true, fixed: true, sortable: true }),
      column('modified', 'files.sort.modified', 150, { sortable: true }),
      column('created', 'files.column.created', 150, { optional: true }),
      column('type', 'files.column.type', 120),
      column('size', 'files.sort.size', 90, { numeric: true, sortable: true }),
      ...(os === 'windows' ? [column('attributes', 'files.column.attributes', 140, { optional: true })] : [
        column('mode', 'files.column.permissions', 110, { optional: true }),
        column('owner', 'files.column.owner', 100, { optional: true }),
      ]),
    ];
  }

  loadPlaces() {
    const manager = this.manager;
    if (this.placesManager === manager) return;
    this.placesManager = manager;
    this.places = undefined;
    void readPlaces(manager, () => this.manager === manager && manager.ready).then(items => {
      if (this.manager !== manager || !manager.ready) return;
      this.places = items ?? [];
      this.onControls();
    });
  }

  placeChoices() {
    return (this.places || []).map(({ path, kind, volume }) => ({
      path, label: placeName({ kind, path, volume }),
    }));
  }

  pathDialog(open = (path) => this.open(path)) {
    const input = h('input', { class: 'input', required: true });
    const suggestions = pathSuggestions(input, () => this.manager, this.device.os);
    const field = h('div', { class: 'path-field' },
      h('label', { class: 'field-label' }, t('files.path'), input), suggestions.list);
    formDialog(t('files.enterPath'), null, [field], t('files.open'), async () => {
      suggestions.clear();
      const manager = this.manager;
      if (!manager?.ready) throw shownError('files.disconnected');
      const { dir } = await manager.request('resolve_dir', { text: input.value }, 'directory');
      await open(dir.path);
    }, { onClose: suggestions.clear });
  }

  space(volume) {
    if (volume?.free === undefined) return '';
    return volume.total === undefined ? t('files.free', { free: fmtSize(volume.free) })
      : t('files.freeOf', { free: fmtSize(volume.free), total: fmtSize(volume.total) });
  }

  async uploadFolder(dir, tree) {
    let cancelled = false;
    let done = 0;
    let failed = 0;
    let bytes = 0, total = 0;
    const items = [];
    const detail = () => t('files.folderUploadProgress', { done, total: items.length, failed });
    const batch = {
      grouped: true,
      progress: offset => task.update(detail(), bytes + offset, total),
      complete(problem) {
        if (cancelled) return;
        if (problem) failed++;
        else bytes += items[done].file.size;
        done++;
        if (done === items.length) task.finish(detail(), failed ? 'bad' : 'ok');
        else batch.progress(0);
      },
    };
    const task = this.transfers.operation(() => t('files.uploadFolder'), () => {
      cancelled = true;
      this.transfers.cancelBatch(batch);
      task.finish(t('files.transfer.cancelled'), 'muted');
    }, '', { direction: 'upload' });
    task.update(loadingText);
    try {
      const locate = folderTargets(this.manager, dir);
      const entries = await tree();
      for (const { file, parts } of entries) {
        if (cancelled) return;
        const target = await locate(parts);
        if (file) items.push({ file, path: target.path, stamp: target.stamp });
      }
      if (cancelled) return;
      if (!this.transfers.ready) throw shownError('files.disconnected');
      if (entries.length && entries.every(entry => !entry.parts.length)) {
        task.remove();
        this.transfers.uploadTree(items);
        return;
      }
      if (items.length) {
        total = items.reduce((size, item) => size + item.file.size, 0);
        batch.progress(0);
        this.transfers.uploadTree(items, batch);
      } else task.finish(t('files.folderUploadProgress', { done: 0, total: 0, failed: 0 }), 'ok');
      this.uploaded(dir.path);
    } catch (error) {
      task.finish(error.message === 'limit' ? t('files.error.limit') : fileErrorText(error), 'bad');
    }
  }

  searchInputChanged() {
    const query = this.searchInput.value.trim();
    this.cancelSearch();
    if (!query) {
      void this.loadFolder(this.path, { editing: true });
      return;
    }
    const search = this.search = { dir: this.dir, query, hidden: this.hidden };
    this.generation++;
    search.timer = setTimeout(() => {
      this.beginListing();
      void this.runSearch(search);
    }, 250);
  }

  cancelSearch() {
    const search = this.search;
    this.search = null;
    if (!search) return;
    clearTimeout(search.timer);
    this.finishListing();
    search.task?.remove();
    if (search.job !== undefined) void this.manager?.request('job_cancel', { job: search.job }).catch(() => {});
  }

  async runSearch(search, previous) {
    const manager = this.manager;
    const hits = [];
    let committed = false;
    search.task = this.transfers.operation(() => t('files.search'), () => this.open(this.path), loadingText);
    try {
      ({ job: search.job } = await manager.request('job_start', { op: {
        kind: 'search', dir: search.dir, query: search.query, hidden: search.hidden,
      } }, 'job_started'));
      if (this.search !== search) {
        void manager.request('job_cancel', { job: search.job }).catch(() => {});
        return;
      }
      for (;;) {
        const update = await manager.request('job_next', { job: search.job }, 'job_update');
        if (this.search !== search) return;
        if (update.state === 'failed' || update.state === 'cancelled') {
          throw shownError(update.why ? 'files.error.' + update.why : 'files.error.io');
        }
        if (update.state === 'queued') continue;
        hits.push(...(update.hits ?? []));
        // Back replays the search through the old extent before exposing any selection.
        if (!committed && previous && hits.length < previous.count && update.state === 'running') continue;
        if (!committed) this.commit(search.dir, { previous, query: search.query });
        for (const { dir, row } of hits) this.rows.append(this.row(row.entry, row, dir, true));
        this.count += hits.length;
        hits.length = 0;

        const { counts, stop } = update;
        const status = () => {
          const progress = t('files.searchCount', { found: numberText(counts.items), checked: numberText(counts.checked) });
          return stop ? `${progress} · ${t(`files.searchStop.${stop}`)}` : progress;
        };
        this.searchStatus = status;
        this.showNotice(status());
        if (!committed) this.restoreSelection(previous);
        committed = true;
        if (update.state !== 'running') {
          search.task.remove();
          break;
        }
        search.task.update(status);
      }
      search.job = undefined;
      this.search = null;
    } catch (error) {
      if (this.search !== search) return;
      this.search = null;
      search.task.finish(() => fileErrorText(error), 'bad');
      this.listingError(error);
    }
  }

  detach({ reconnecting = false } = {}) {
    this.reportView(false);
    this.generation++;
    this.commands.pending = null;
    this.cancelSearch();
    this.clearSelection();
    this.editor.close();
    this.preview.reset();
    const manager = this.manager;
    this.manager = null;
    if (!this.owner) {
      for (const child of this.directories ?? []) child.detach({ reconnecting });
      manager?.close();
      manager?.channel?.close();
      this.content?.channel.close();
    }
    this.content = null;
    this.workspace = null;
    if (reconnecting) {
      this.notice.hidden = true;
      this.update();
    } else this.fail();
  }

  get ready() { return !!this.manager?.ready && this.connected(); }

  get canUpload() { return this.ready && this.listed && !this.roots && this.transfers.ready; }

  bindDrop() {
    this.el.addEventListener('dragover', (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.canUpload ? 'copy' : 'none';
    });
    this.el.addEventListener('drop', (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      if (!this.canUpload) return;
      const { roots, files } = dropped(e.dataTransfer);
      this.uploadFolder(this.dir, () => droppedTree(roots, files));
    });
  }

  // The upload itself waits for its transfers (uploadFolder).
  get canUploadElsewhere() { return this.ready; }

  // Files dropped on another folder, like a place in the sidebar: they go there and the open folder stays.
  async uploadInto(path, { roots, files }) {
    if (!this.canUploadElsewhere) return;
    const { dir } = await this.manager.request('list', { path, sort: this.sort, hidden: false, folders_only: true }, 'listing');
    if (dir) await this.uploadFolder(dir, () => droppedTree(roots, files));
  }

  uploaded(path) { return this.refreshFolder(path); }

  refreshFolder(path) {
    return this.enqueue(() => {
      if (this.listed && this.path.length === path.length && path.every((part, i) => this.path[i] === part)) {
        return this.loadFolder(path, { keepContent: true });
      }
    });
  }

  // The manager stays warm for shortcuts and terminal paths even with no folder on screen.
  showDrives(visible) {
    this.drivesVisible = visible;
    this.reportView();
  }

  reportView(visible = this.ready && (this.drivesVisible || !this.el.hidden)) {
    this.workspace?.fileVisibility?.(this, visible);
  }

  update() {
    const ready = this.ready;
    this.reportView();
    this.mkdir.disabled = !ready || !this.listed || this.roots || !!this.queue;
    this.upload.disabled = !this.canUpload || !this.hasCap(CAPS.WORKSPACE);
    this.back.disabled = !ready || !this.history.length || !!this.queue;
    this.refresh.disabled = !ready;
    this.searchButton.disabled = !ready || !this.dir;
    this.placesMenu.el.querySelector('button').disabled = !ready;
    this.menu.el.querySelector('button').disabled = !ready;
    if (!ready) this.observer.disconnect();
    if (this.el.hidden || !ready || this.queue) return;
    if (!this.started) this.open(this.takeWanted() ?? this.savedFolder(), { restore: true });
    else if (this.cursor) this.observer.observe(this.tail);
  }

  show(visible) {
    const entering = visible && this.el.hidden;
    this.el.hidden = !visible;
    if (!visible) {
      this.observer.disconnect();
      this.entryMenu?.close();
      this.menu.close();
      this.folderMenu.close();
      this.details.dismiss();
    }
    // Moving a live view between hosts is not a new folder visit.
    if (entering && this.started && this.ready && this.wanted) this.open(this.takeWanted(), { restore: true });
    this.update();
  }

  // A folder to show: now when the view can list, else as soon as it can, in place of the one it showed last.
  want(path) {
    if (this.ready && !this.el.hidden && this.started) return this.open(path);
    this.wanted = path;
  }

  takeWanted() {
    const path = this.wanted;
    this.wanted = undefined;
    return path;
  }

  savedFolder() {
    try {
      const path = JSON.parse(store.get(this.dirKey));
      if (Array.isArray(path) && path.every((part) => typeof part === 'string')) return path;
    } catch { /* An invalid saved path opens the top level. */ }
  }

  drawPath() {
    const items = crumbs(this.path || []);
    this.breadcrumbs.replaceChildren(this.placesMenu.el, ...items.flatMap(({ label, path }, i) => [
      h('span', { 'aria-hidden': 'true' }, '›'),
      h('button', {
        class: 'btn text compact', type: 'button', title: label,
        'aria-current': i === items.length - 1 && this.path ? 'location' : null,
        onclick: () => this.open(path),
      }, h('bdi', {}, label)),
    ]));
    this.breadcrumbs.scrollLeft = this.breadcrumbs.scrollWidth;
    // Where it is shows outside it too, in a layer's title.
    this.onPath();
  }

  open(path, options) {
    this.cancelSearch();
    const request = this.enqueue(() => {
      if (!options?.signal?.aborted) return this.loadFolder(path, options);
    });
    this.pendingFolderOpen = request;
    return request.finally(() => {
      if (this.pendingFolderOpen === request) this.pendingFolderOpen = null;
    });
  }

  beginListing() {
    if (!this.loading.waiting) {
      this.savedTop = this.list.scrollTop;
      this.returnToList = this.list.contains(document.activeElement);
    }
    this.loading.start();
    this.footer.hidden = true;
    this.folderMenu.close();
    this.entryMenu?.close();
  }

  finishListing(after) {
    this.footer.hidden = !this.listed || !!this.query;
    this.loading.end();
    if (this.returnToList && document.activeElement === document.body) this.list.focus({ preventScroll: true });
    this.returnToList = false;
    after?.();
  }

  listingError(error) {
    this.searchInput.value = this.query ?? '';
    this.searchStatus = null;
    this.showNotice(fileErrorText(error));
    this.finishListing(() => { this.list.scrollTop = this.savedTop; });
  }

  // Only a successful listing changes the path, controls, selection and history.
  commit(dir, { previous, query, sort, hidden, keepContent, restore, editing, roots } = {}) {
    const path = dir?.path ?? [];
    if (previous) this.history.pop();
    else if (this.listed && !restore && JSON.stringify(path) !== JSON.stringify(this.path)) {
      this.history.push({ path: this.path, query: this.query, sort: this.sort, hidden: this.hidden,
        top: this.savedTop, count: this.count, ...this.entries.snapshot() });
    }
    this.sort = previous?.sort ?? sort ?? this.sort;
    this.hidden = previous?.hidden ?? hidden ?? this.hidden;
    if (sort) store.set(SORT_KEY, this.sort.by + ':' + this.sort.direction);
    if (hidden !== undefined) store.set(HIDDEN_KEY, this.hidden ? '1' : '0');
    this.columns.draw();
    this.revealed = null;
    this.dir = dir;
    this.path = path;
    this.roots = !!roots;
    this.columns.head.hidden = this.roots;
    this.listed = true;
    this.query = query;
    this.searchStatus = null;
    this.searchBar.hidden = !query && !editing;
    if (!editing) this.searchInput.value = query ?? '';
    if (query) this.searchPlaceholder();
    this.entries = new FileSelection();
    this.count = 0;
    this.renderSelection();
    if (keepContent) this.preview.resetThumbnails();
    else {
      this.editor.close();
      this.preview.reset();
    }
    this.cursor = undefined;
    this.rows.replaceChildren();
    store.set(this.dirKey, JSON.stringify(path));
    rememberFolder(this.device.id, path);
    this.drawPath();
    this.update();
  }

  restoreSelection(previous) {
    if (previous) {
      this.entries.replace(previous.selected, previous.anchor);
      this.renderSelection();
    }
    this.finishListing(() => {
      this.list.scrollTop = previous?.top ?? 0;
      this.revealed?.scrollIntoView({ block: 'nearest' });
      this.revealed = null;
    });
  }

  async loadFolder(path, options = {}) {
    this.started = true;
    this.cancelSearch();
    this.beginListing();
    const generation = ++this.generation;
    const { previous = this.dockedSelection, restore, signal, reveal } = options;
    this.dockedSelection = undefined;
    const { sort = this.sort, hidden = this.hidden } = previous ?? options;
    const current = () => generation === this.generation && !signal?.aborted;
    try {
      const result = await this.page({ path, sort, hidden });
      if (!current()) return;
      if (previous?.query) {
        if (!result.dir) throw shownError('files.error.stale');
        this.search = { dir: result.dir, query: previous.query, hidden };
        return this.runSearch(this.search, previous);
      }
      // Locate an offered file in the fresh listing, including later pages.
      const matches = row => row.entry.name === reveal.entry;
      let target = reveal ? result.rows.find(matches) : undefined;
      while (result.cursor && (result.rows.length < previous?.count || (reveal && !target))) {
        const more = await this.page({ path, sort, hidden, cursor: result.cursor });
        if (!current()) return;
        if (reveal) target ??= more.rows.find(matches);
        result.rows.push(...more.rows);
        result.cursor = more.cursor;
      }
      this.commit(result.dir, { ...options, roots: result.roots });
      this.appendPage(result, target, reveal);
      this.restoreSelection(previous);
      if (options.activate && !this.el.hidden) {
        if (target?.ref && target.entry.kind === 'file') void this.openFile(target);
        else this.showNotice(t('files.error.not_found'));
      }
    } catch (error) {
      if (!current()) return;
      if (restore && path?.length && ['not_found', 'invalid_path', 'not_regular'].includes(error.why)) return this.loadFolder([]);
      this.listingError(error);
    } finally {
      if (generation === this.generation && signal?.aborted) this.finishListing();
    }
  }

  page(fields) {
    if (!this.manager?.ready) throw shownError('files.disconnected');
    return this.manager.request('list', { ...fields, folders_only: false }, 'listing');
  }

  next() {
    if (!this.ready || this.queue || this.search || !this.cursor || this.el.hidden) return;
    return this.enqueue(async () => {
      const generation = this.generation;
      try {
        const result = await this.page({ path: this.path, cursor: this.cursor, sort: this.sort, hidden: this.hidden });
        if (generation === this.generation) this.appendPage(result);
      } catch (error) {
        if (generation !== this.generation) return;
        this.cursor = undefined;
        if (error.why === 'stale') return this.loadFolder(this.path);
        this.showNotice(fileErrorText(error));
      }
    }, true);
  }

  appendPage(result, target, reveal) {
    this.cursor = result.cursor;
    const rendered = result.rows.map(row => this.row(row.entry, row, result.dir));
    this.rows.append(...rendered);
    this.count += rendered.length;
    if (target) {
      // A name alone can locate an upload, but cannot establish a selection.
      this.revealed = rendered[result.rows.indexOf(target)];
      const id = entryId(reveal);
      this.entries.replace([id], id);
      this.renderSelection();
    }
    const { volume, count } = result;
    this.drawFooter = () => this.footer.replaceChildren(h('span', { class: 'space' }, this.space(volume)),
      t('files.items', { n: numberText(count) }));
    this.drawFooter();
    this.showNotice('', { empty: !this.cursor && !this.count });
  }

  row(entry, managed, dir, search = false) {
    const name = displayName(entry.name);
    const actions = this.roots && !search ? ['open'] : entryActions(entry);
    const path = dir?.path || this.path;
    if (managed) managed.ref = entryReference(dir, managed);
    const open = () => this.open([...path, entry.name]);
    const button = toolButton({ icon: ICONS.more, class: 'entry-menu' });
    const menu = dropdown(Symbol(), button, (item, heading, separator) => {
      this.entryMenu = menu;
      return this.commands.items(item, separator, managed, entry, open);
    }, { keyboard: true, compact: true, className: 'file-context' });
    const activate = actions.includes('open') ? open
      : managed?.ref && entry.kind === 'file' ? () => this.openFile(managed) : null;
    const select = () => {
      if (!checkbox || checkbox.disabled || checkbox.checked && this.entries.selected.size === 1) return;
      this.entries.replace([checkbox.entryId], checkbox.entryId);
      this.renderSelection();
    };
    let touch = false;
    const label = entryOpen(name, event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) this.toggle(checkbox, event.shiftKey);
      else if (!managed?.ref || this.roots || !event.detail || touch || event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents) activate?.();
      else if (event.detail === 1) select();
      else if (event.detail === 2) activate?.();
    });
    label.addEventListener('pointerdown', event => { touch = event.pointerType === 'touch'; });
    // Beside the name: where a link leads, or where a search found it.
    const beside = search ? crumbs(path).map(({ label }) => label).join(' › ') : entry.target === undefined ? '' : `→ ${displayName(entry.target)}`;
    const drive = this.roots && !search;
    const checkbox = managed && h('input', { class: 'files-check', type: 'checkbox',
      disabled: !managed.ref, onclick: event => this.toggle(checkbox, event.shiftKey) });
    if (checkbox && !checkbox.disabled) this.entries.add(managed, checkbox);
    const modified = cell('modified'), created = cell('created'), type = cell('type');
    const size = cell('size', '', { numeric: true }), attributes = cell('attributes'), meta = h('div', { class: 'files-meta' });
    const row = h('div', { class: managed ? 'list-row dense files-row sel' : 'list-row dense files-row', role: 'listitem', 'data-cells': '' },
      checkbox && h('label', { class: 'files-select' }, checkbox),
      h('div', { class: 'files-label', 'data-column': 'name' }, this.preview.marker(managed, entryIcon(entry.kind, name)), label,
        beside ? h('span', { class: 'files-beside', title: beside }, h('bdi', {}, beside)) : null),
      modified, created, type, size, attributes,
      cell('mode', entry.mode === undefined ? '' : permissions(entry)), cell('owner', entry.owner === undefined ? '' : safeText(entry.owner)),
      meta, this.roots ? null : menu.el);
    if (!this.roots) holdToOpen(row, menu, {
      keyboard: true, touchOnly: true,
      allows: event => !event.target.closest('.dropdown, .files-select'),
      beforeOpen: () => { if (!checkbox?.checked) select(); },
    });
    this.columns.dress(row);
    bindTexts(row, () => {
      button.ariaLabel = t('files.entryActions', { name });
      if (checkbox) checkbox.ariaLabel = t('files.selectEntry', { name });
      modified.title = modified.textContent = entry.modified === undefined ? '' : dateTimeText(entry.modified * 1000);
      created.title = created.textContent = entry.created === undefined ? '' : dateTimeText(entry.created * 1000);
      type.title = type.textContent = drive ? t('files.drive') : fileType(entry);
      size.title = size.textContent = entry.kind === 'folder' ? '' : fmtSize(entry.size);
      attributes.title = attributes.textContent = entry.attributes?.map(attribute => t('files.attribute.' + attribute)).join(' · ') ?? '';
      meta.textContent = [size.textContent, modified.textContent].filter(Boolean).join(' · ');
    });
    return row;
  }

  selectedRows() { return this.entries.rows; }

  toggle(box, range) {
    if (!box || box.disabled) return;
    this.entries.toggle(box.entryId, range);
    this.renderSelection();
  }

  selectionKey(event) {
    if (event.target.closest('.menu, textarea, input:not(.files-check), [contenteditable]')) return;
    if (event.isComposing || event.defaultPrevented || this.el.classList.contains('editing') || !this.preview.el.hidden) return;
    if (this.commands.key(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const { key, target } = event;
    const entries = this.entries;
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'a') entries.replace(entries.ids);
    else if (key === 'Escape' && entries.selected.size) entries.replace([]);
    else if (event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(key)) {
      const box = target.closest('.files-row')?.querySelector('.files-check:enabled');
      if (!box) return;
      const ids = entries.ids;
      const next = ids[ids.indexOf(box.entryId) + (key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      entries.anchor ??= box.entryId;
      entries.toggle(next, true);
      entries.shown.get(next).box.closest('.files-row').querySelector('.entry-open').focus();
    } else return;
    this.renderSelection();
    event.preventDefault();
    event.stopPropagation();
  }

  clearSelection() {
    this.entries.replace([]);
    this.renderSelection();
  }

  transferable(rows) {
    return rows.length > 0 && rows.every((row) => ['file', 'folder'].includes(row.entry.kind));
  }

  renderSelection() {
    this.details.render();
    const rows = this.selectedRows();
    this.selection.hidden = !rows.length;
    if (!rows.length) return;
    const sum = rows.reduce((size, { entry }) => entry.kind === 'file' ? size + entry.size : size, 0);
    const total = fmtSize(sum);
    const valid = this.transferable(rows);
    const summary = t('files.selected', { n: numberText(rows.length), size: total });
    const options = [
      ['download', () => this.actions.download(rows), this.commands.downloadable(rows)],
      ['moveTo', () => this.actions.pick('move', rows), valid],
      ['copyTo', () => this.actions.pick('copy', rows), valid],
      ['delete', () => this.actions.remove(rows), true],
      ['clearSelection', () => this.clearSelection(), true],
    ];
    this.selection.replaceChildren(h('span', { class: 'files-sel-summary', role: 'status' },
      summary, rows.some(({ entry }) => entry.kind === 'folder') ? h('small', {}, ' · ', t('files.folderSizesExcluded')) : null),
    h('div', { class: 'files-sel-actions' }, options.map(([key, run, enabled]) =>
      h('button', { class: 'btn compact' + (key === 'delete' ? ' danger' : ''), type: 'button', disabled: !enabled, onclick: run },
        t('files.' + key)))));
  }

  editable(row) {
    return !!this.workspace && row?.preview === 'text' && row.entry.size <= 1024 * 1024;
  }

  download(entry, path, stamp, { shareImage, signal } = {}) {
    const name = displayName(entry.name);
    this.transfers.download(path, entry.name, name, decodeName(entry.name).value ?? name, stamp,
      { imageSize: shareImage || /\.(?:png|jpe?g|webp|gif|heic|avif)$/i.test(name) ? entry.size : undefined, signal });
  }

  get localFileBrowser() {
    return this.device.here && this.hasCap(CAPS.FILE_BROWSER);
  }

  async browseLocal(dir, entry) {
    if (!this.localFileBrowser) return false;
    const manager = this.manager;
    try {
      if (entry) await manager.request('reveal_entry', { entry });
      else await manager.request('open_folder', { dir });
      return true;
    } catch (error) {
      if (manager !== this.manager) return true;
      if (error.why === 'unsupported' || error.why === 'io') return false;
      throw error;
    }
  }

  // All entry points use the host's stamped reference and its open_default decision.
  // A terminal needs a Files surface only for the preview, never for a local launch.
  async openFile(row, { action = 'open', present } = {}) {
    const name = displayName(row.entry.name);
    const html = /\.html?$/i.test(name);
    const native = this.openable(row);
    if (action === 'reveal' || (action === 'open' && !native && row.ref && this.localFileBrowser)) {
      try {
        if (await this.browseLocal(row.ref.dir, row.ref)) return;
        if (action === 'reveal') return this.showNotice(t('files.error.unsupported'));
      } catch (error) {
        if (present) throw error;
        return this.showNotice(fileErrorText(error));
      }
    }
    const ask = present && !this.device.here || ((!row.preview || html) && (native || this.transfers.ready || present));
    if (action === 'open' && !(native && this.device.here) && ask) {
      const manager = this.manager;
      action = await chooseOne({
        heading: name, line: this.device.name, cancelLabel: t('common.cancel'),
        rows: () => [
          present && { id: 'reveal', name: t('terminal.pathReveal') },
          native && { id: 'native', name: t('files.openOn', { name: this.device.name }), icon: ICONS.laptop },
          this.transfers.ready && { id: 'download', name: t('files.downloadHere'), sub: html ? t('files.htmlSingle') : '' },
          row.preview && { id: 'preview', name: t(html ? 'files.source' : 'files.preview') },
        ].filter(Boolean),
      });
      if (!action || manager !== this.manager) return;
      if (action === 'reveal') return present(row.ref);
      if (action === 'download') return this.download(row.entry, row.ref.dir.path, row.ref.stamp);
    }
    if (native && (action === 'native' || (action === 'open' && this.device.here))) {
      const manager = this.manager;
      try {
        await manager.request('open_default', { entry: row.ref });
        if (action === 'native' && this.manager === manager && !this.device.here && this.hasCap(CAPS.DESK)) {
          if (present) this.terminals?.openedOn?.(this.device);
          else this.showDesktop?.();
        }
        return;
      } catch (error) {
        if (this.manager !== manager) return;
        if (action === 'native' || !row.preview) {
          if (present) throw error;
          return this.showNotice(fileErrorText(error));
        }
      }
    }
    if (present && !await present()) return;
    return this.preview.show(row);
  }

  openable(row) {
    return !!row?.ref && row.open_default === true;
  }

  // The absolute path of a folder, or of a name in it, as the computer writes it; names that are not text have none.
  async withPath(dir, name, use) {
    try {
      const { absolute } = await this.manager.request('resolve_dir', { dir }, 'directory');
      const value = name === null ? '' : decodeName(name).value;
      if (!absolute || value === undefined) throw shownError('files.pathUnavailable');
      const separator = this.device.os === 'windows' ? '\\' : '/';
      use(typedLocation(value ? absolute.replace(/[\\/]+$/, '') + separator + value : absolute));
    } catch (error) { this.showNotice(fileErrorText(error)); }
  }

  nameDialog(path, entry, ref) {
    if (!this.ready || !(ref || !entry && this.dir)) return;
    const seed = entry ? decodeName(entry.name).value : '';
    const input = h('input', { class: 'input', value: seed && seed === safeText(seed) ? seed : '', required: true });
    formDialog(t(entry ? 'common.rename' : 'files.mkdir'), null,
      [h('label', { class: 'field-label' }, t('common.name'), input)], t('common.save'), async () => {
        if (entry && input.value === seed) return;
        if (!this.manager?.ready) throw shownError('files.disconnected');
        if (ref) await this.manager.request('rename', { entry: ref, name: input.value });
        else await this.manager.request('mkdir', { dir: this.dir, name: input.value }, 'directory');
        await this.open(this.path);
      });
    input.select();
  }

  enqueue(action, automatic = false) {
    this.observer.disconnect();
    const result = (this.queue || Promise.resolve()).then(() => {
      if (!automatic || this.queue === tail) return action();
    });
    const done = () => {
      if (this.queue === tail) {
        this.queue = null;
        this.update();
      }
    };
    const tail = result.then(done, done);
    this.queue = tail;
    return result;
  }

  showNotice(text, { empty = false } = {}) {
    this.notice.textContent = text;
    this.notice.hidden = !text;
    this.empty.hidden = !empty;
  }

  fail() {
    this.finishListing();
    this.showNotice(t('files.disconnected'));
    this.update();
  }

  destroy() {
    this.owner?.directories.delete(this);
    this.details.dismiss();
    this.size.disconnect();
    this.cancelSearch();
    this.clearSelection();
    this.editor.close({ discard: true });
    this.preview.reset();
    this.detach();
    this.observer.disconnect();
    this.entryMenu?.close();
    this.menu.close();
    this.folderMenu.close();
    this.fail();
  }
}
