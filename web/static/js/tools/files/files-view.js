import { fileErrorText } from '../../models/file-error.js';
// A paged directory in the data-only session.
import { copyToClipboard } from '../../ui/clipboard.js';
import { h, openFilePicker } from '../../core/dom.js';
import { entryIcon, entryOpen, ICONS, emptyState, notice } from '../../ui/controls.js';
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
const NARROW = 560;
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
    this.selected = new Map();
    this.history = [];
    this.back = toolButton({ icon: ICONS.titleBack, label: 'nav.back', class: 'files-back', disabled: true,
      onclick: () => {
        const previous = this.history.at(-1);
        if (previous) this.open(previous.path, { previous });
      } });
    this.actions = new FileActions(this);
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
    this.menu = toolbarMenu('files:bar', actions, (item, heading) => [
      item(t('files.home'), () => this.open()),
      this.listed && !this.roots && item(t('files.mkdir'), () => this.enqueue(() => this.nameDialog(this.path))),
      this.dir && this.terminals && item(t('files.terminalHere'), () => this.withPath(this.dir, null, this.terminals.openIn)),
      this.manager?.ready && item(t('files.showHidden'), () => {
        this.hidden = !this.hidden;
        store.set(HIDDEN_KEY, this.hidden ? '1' : '0');
        this.open(this.path);
      }, { checked: this.hidden }),
      this.manager?.ready && heading(t('files.sort'), (item) => SORT_FIELDS.flatMap((by) => SORT_DIRECTIONS.map((direction) =>
        item(`${t(`files.sort.${by}`)} ${direction === 'asc' ? '↑' : '↓'}`, () => this.sortBy({ by, direction }),
          { checked: this.sort.by === by && this.sort.direction === direction })))),
      heading(t('table.columns'), (item) => this.columns.choices(item)),
      this.dir && this.transferable(this.selectedRows()) && item(t('files.compress'), () => this.actions.zip(this.selectedRows())),
      this.content?.ready && this.transferable(this.selectedRows()) && item(t('files.send'), () => sendToComputer(this, this.selectedRows())),
    ]);
    this.menu.el.classList.add('files-menu');
    this.rows = h('div', { class: 'list plain', role: 'list' });
    this.tail = h('div', { 'aria-hidden': 'true' });
    this.empty = emptyState('');
    this.empty.setAttribute('role', 'status');
    this.list = h('div', { class: 'files-list' }, this.rows, this.tail, this.empty);
    this.loading = waitSlot(this.list);
    const zoom = fileButton('100%', null);
    zoom.classList.add('files-zoom');
    let scale = 100;
    const sizes = toolbarMenu('files:zoom', zoom, (item) => [75, 90, 100, 110, 125, 150].map((size) =>
      item(size + '%', () => {
        scale = size;
        zoom.textContent = size + '%';
        this.list.style.setProperty('--file-scale', size / 100);
      }, { checked: size === scale })));
    this.bar = h('div', { class: 'files-bar' }, this.back, this.breadcrumbs, this.refresh, sizes.el, this.menu.el);
    this.el = h('section', { class: 'files-surface', hidden: true },
      this.bar, this.picker, this.selection, this.notice, this.list);
    this.columns = tableColumns({ key: 'deskway.files.columns', table: this.list, columns: this.columnsOf(device), sort: () => this.sort,
      onSort: (sort) => this.sortBy(sort) });
    // Measure the selected columns at their minimum widths even while the rows are stacked.
    const minimum = h('div', { class: 'files-minimum' });
    this.list.prepend(h('div', { class: 'files-measure', 'aria-hidden': 'true' }, minimum), this.columns.head);
    this.size = new ResizeObserver(() => {
      this.el.toggleAttribute('data-narrow', this.el.clientWidth < NARROW);
      this.list.toggleAttribute('data-stacked', this.rows.clientWidth < minimum.offsetWidth);
      // Follow the grid edge even when a native scrollbar takes space at the end of the list.
      if (this.rows.offsetWidth) {
        const inset = this.list.getBoundingClientRect().right - this.rows.getBoundingClientRect().right;
        this.bar.style.setProperty('--files-end', Math.round(inset) + 'px');
      }
    });
    for (const target of [this.el, this.rows, minimum]) this.size.observe(target);
    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) this.next();
    }, { root: this.list, rootMargin: '120px' });
    this.list.addEventListener('scroll', () => this.entryMenu?.close(), { passive: true });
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
      if (this.search?.status) this.notice.textContent = this.search.status();
      this.empty.querySelector('p').textContent = t('files.empty');
      this.columns.draw();
      if (!this.el.isConnected) applyTexts(this.el);
      if (!this.footer.hidden) this.drawFooter();
      this.renderSelection();
    };
    this.relabel();
    this.bindDrop();
    this.drawPath();
    this.loading.start();
    this.update();
  }

  connect(workspace) {
    if (this.manager) return;
    const channel = workspace.openFileManager();
    const manager = new FileManager(channel, () => {
      if (this.manager !== manager) return;
      const closed = channel.readyState === 'closed';
      if (closed) this.manager = null;
      this.managerChanged();
      if (closed && this.workspace === workspace && this.connected()) this.connect(workspace);
    });
    this.manager = manager;
    this.workspace = workspace;
    if (!this.content) this.createContent();
  }

  createContent() {
    const channel = this.workspace.openFileContent();
    const content = new FileContent(channel);
    this.content = content;
    channel.addEventListener('open', () => {
      if (this.content === content) this.renderSelection();
    });
    channel.addEventListener('close', () => {
      if (this.content !== content) return;
      this.content = null;
      this.preview.reset();
      this.renderSelection();
    });
    return content;
  }

  async openContent() {
    if (!this.workspace || !this.manager?.ready) throw shownError('files.disconnected');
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
    const uploadMenu = toolbarMenu('files:upload', this.upload, (item) => [
      item(t('files.uploadFiles'), () => {
        this.uploadPath = this.path;
        this.uploadStamp = this.dir?.stamp;
        openFilePicker(this.picker);
      }),
      item(t('files.uploadFolder'), () => {
        this.folderUploadDir = this.dir;
        openFilePicker(this.folderPicker);
      }),
    ]);
    this.refresh.before(this.searchButton, uploadMenu.el);
    this.el.insertBefore(this.searchBar, this.notice);
    this.el.append(this.folderPicker, this.footer, this.preview.el);
  }

  sortBy(sort) {
    this.sort = sort;
    store.set(SORT_KEY, `${sort.by}:${sort.direction}`);
    this.columns.draw();
    this.open(this.path);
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
    this.places = [];
    void readPlaces(manager, () => this.manager === manager && manager.ready).then(items => {
      if (!items) return;
      this.places = items;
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
    const items = [];
    const batch = { complete: (problem) => {
      if (cancelled) return;
      if (problem) failed++;
      done++;
      const detail = t('files.folderUploadProgress', { done, total: items.length, failed });
      if (done === items.length) task.finish(detail, failed ? 'bad' : 'ok');
      else task.update(detail);
    } };
    const task = this.transfers.operation(() => t('files.uploadFolder'), () => {
      cancelled = true;
      this.transfers.cancelBatch(batch);
      task.finish(t('files.transfer.cancelled'));
    });
    task.update(loadingText);
    try {
      const locate = folderTargets(this.manager, dir);
      for (const { file, parts } of await tree()) {
        if (cancelled) return;
        const target = await locate(parts);
        if (file) items.push({ file, path: target.path, stamp: target.stamp });
      }
      if (cancelled) return;
      if (!this.transfers.ready) throw shownError('files.disconnected');
      if (items.length) {
        task.update(t('files.folderUploadProgress', { done, total: items.length, failed }));
        this.transfers.uploadTree(items, batch);
      } else task.finish(t('files.folderUploadProgress', { done: 0, total: 0, failed: 0 }), 'ok');
      this.uploaded(dir.path);
    } catch (error) {
      task.finish(error.message === 'limit' ? t('files.error.limit') : fileErrorText(error), 'bad');
    }
  }

  searchInputChanged() {
    const query = this.searchInput.value.trim();
    if (!query) {
      // This is still the same folder. Keep its directory handle for the next
      // keystroke, even if the first page has not returned by then.
      void this.loadFolder(this.path, { editing: true });
      return;
    }
    this.cancelSearch();
    this.clearSelection();
    const search = { dir: this.dir, query };
    this.generation++;
    this.search = search;
    search.timer = setTimeout(() => this.runSearch(search), 250);
  }

  cancelSearch() {
    const search = this.search;
    this.search = null;
    if (!search) return;
    clearTimeout(search.timer);
    search.task?.finish(() => t('files.transfer.cancelled'));
    if (search.job !== undefined) void this.manager.request('job_cancel', { job: search.job }).catch(() => {});
  }

  async runSearch(search) {
    const manager = this.manager;
    search.task = this.transfers.operation(() => t('files.search'), () => this.open(this.path), loadingText);
    try {
      this.cursor = undefined;
      this.rows.replaceChildren();
      this.footer.hidden = true;
      this.preview.reset();
      this.loading.start();
      ({ job: search.job } = await manager.request('job_start', { op: {
        kind: 'search', dir: search.dir, query: search.query, hidden: this.hidden,
      } }, 'job_started'));
      if (this.search !== search) {
        void manager.request('job_cancel', { job: search.job }).catch(() => {});
        return;
      }
      for (;;) {
        const update = await manager.request('job_next', { job: search.job }, 'job_update');
        if (this.search !== search) return;
        for (const { dir, row } of update.hits || []) this.rows.append(this.row(row.entry, row, dir, true));
        const { counts, stop } = update;
        const status = () => {
          const progress = t('files.searchCount', { found: numberText(counts.items), checked: numberText(counts.checked) });
          return stop ? `${progress} · ${t(`files.searchStop.${stop}`)}` : progress;
        };
        search.status = status;
        this.showNotice(status());
        if (update.state !== 'running') {
          search.task.finish(status);
          break;
        }
        search.task.update(status);
      }
      search.job = undefined;
    } catch (error) {
      search.status = () => fileErrorText(error);
      search.task.finish(search.status, 'bad');
      if (this.search === search) this.showNotice(search.status());
    }
  }

  detach({ reconnecting = false } = {}) {
    this.cancelSearch();
    this.clearSelection();
    this.editor.close();
    this.preview.reset();
    const manager = this.manager;
    this.manager = null;
    manager?.close();
    manager?.channel?.close();
    this.content?.channel.close();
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

  update() {
    const ready = this.ready;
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
    }
    if (entering) {
      this.sort = savedSort(this.sort);
      const hidden = store.get(HIDDEN_KEY);
      if (hidden !== null) this.hidden = hidden === '1';
      this.columns.draw();
      // A pending folder request takes precedence over the saved location on entry.
      if (this.started && this.ready && (this.wanted || !this.pendingFolderOpen)) this.open(this.takeWanted() ?? this.savedFolder() ?? this.path, { restore: true });
    }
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
    const request = this.enqueue(async () => {
      if (options?.signal?.aborted) return;
      const from = this.listed && !options?.restore && {
        path: this.path, top: this.list.scrollTop, count: this.rows.childElementCount,
        names: new Set(this.selectedRows().map(row => row.entry.name)),
      };
      await this.loadFolder(path, options);
      if (!this.listed) return;
      const previous = options?.previous;
      if (previous) {
        this.history.pop();
        while (this.cursor && this.rows.childElementCount < previous.count) await this.load(this.cursor);
        this.replaceSelection(this.entries().filter(box => previous.names.has(box.managed.entry.name)));
        this.list.scrollTop = previous.top;
      } else if (from && JSON.stringify(from.path) !== JSON.stringify(this.path)) this.history.push(from);
    });
    this.pendingFolderOpen = request;
    return request.finally(() => {
      if (this.pendingFolderOpen === request) this.pendingFolderOpen = null;
    });
  }

  async loadFolder(path, { keepContent = false, restore = false, reveal, editing = false } = {}) {
    this.revealEntry = reveal;
    this.started = true;
    this.generation++;
    this.path = path;
    this.listed = false;
    if (!editing) {
      this.dir = undefined;
      this.searchBar.hidden = true;
      this.searchInput.value = '';
    }
    this.cancelSearch();
    this.clearSelection();
    if (keepContent) this.preview.resetThumbnails();
    else {
      this.editor.close();
      this.preview.reset();
    }
    this.footer.hidden = true;
    this.upload.disabled = true;
    this.cursor = undefined;
    this.entryMenu?.close();
    this.list.scrollTop = 0;
    this.rows.replaceChildren();
    this.drawPath();
    this.update();
    this.loading.start();
    await this.load(undefined, restore);
  }

  next() {
    if (this.ready && !this.queue && !this.search && this.cursor && !this.el.hidden) return this.enqueue(() => this.load(this.cursor), true);
  }

  async load(cursor, restore = false) {
    const generation = this.generation;
    try {
      // A reconnect drops the manager until the new one opens.
      if (!this.manager?.ready) throw shownError('files.disconnected');
      const result = await this.manager.request('list', { path: this.path, cursor, sort: this.sort, hidden: this.hidden, folders_only: false }, 'listing');
      if (generation !== this.generation) return;
      if (!cursor) {
        this.path = result.dir?.path || [];
        store.set(this.dirKey, JSON.stringify(this.path));
        rememberFolder(this.device.id, this.path);
        this.dir = result.dir;
        this.listed = true;
        this.roots = result.roots === true;
        this.drawPath();
      }
      this.cursor = result.cursor;
      const revealed = this.revealEntry;
      const sameEntry = (row) => row.entry.name === revealed?.entry.name;
      const rows = cursor && revealed ? result.rows.filter((row) => !sameEntry(row)) : result.rows;
      // A row it was given is shown even when the page does not have it; a name alone only picks it out.
      if (!cursor && revealed?.stamp && !rows.some(sameEntry)) rows.unshift(revealed);
      const rendered = rows.map((row) => this.row(row.entry, row, result.dir));
      this.rows.append(...rendered);
      if (!cursor && revealed) {
        const target = rendered[rows.findIndex(sameEntry)];
        target?.querySelector('.files-check')?.click();
        target?.scrollIntoView({ block: 'nearest' });
      }
      const { volume, count } = result;
      this.drawFooter = () => this.footer.replaceChildren(h('span', { class: 'space' }, this.space(volume)),
        t('files.items', { n: numberText(count) }));
      this.drawFooter();
      this.footer.hidden = false;
      this.showNotice('', { empty: !this.cursor && !this.rows.childElementCount });
    } catch (error) {
      if (generation !== this.generation) return;
      this.cursor = undefined;
      if (cursor && error.why === 'stale') { await this.loadFolder(this.path); return; }
      if (restore && this.path?.length && ['not_found', 'invalid_path', 'not_regular'].includes(error.why)) {
        await this.loadFolder([]);
        return;
      }
      this.showNotice(fileErrorText(error));
    }
  }

  row(entry, managed, dir, search = false) {
    const name = displayName(entry.name);
    const actions = this.roots && !search ? ['open'] : entryActions(entry);
    const path = dir?.path || this.path;
    const preview = managed?.preview && this.workspace;
    if (managed && dir) managed.ref = { dir, entry: entry.name, stamp: managed.stamp };
    const open = () => this.open([...path, entry.name]);
    const button = toolButton({ icon: ICONS.more, class: 'entry-menu' });
    const menu = dropdown(Symbol(), button, (item) => {
      this.entryMenu = menu;
      const ref = managed?.ref;
      const valid = entry.kind === 'file' || entry.kind === 'folder';
      const downloadable = ref && (entry.kind === 'file' ? this.transfers.ready : entry.kind === 'folder' && this.content?.ready);
      const archive = entry.kind === 'file' && /[.]zip$/i.test(decodeName(entry.name).value || '');
      return [
        actions.includes('open') && item(t('files.open'), open),
        preview && item(t('files.preview'), () => this.preview.show(managed)),
        ref && this.editable(managed) && item(t('files.edit'), () => this.editor.open(managed)),
        downloadable && item(t('files.download'), () => this.actions.download([managed])),
        this.openable(managed) && item(t('files.openDefault'), () => this.openDefault(ref)),
        ref && entry.kind === 'folder' && this.terminals && item(t('files.terminalHere'), () => this.withPath(dir ?? this.dir, entry.name, this.terminals.openIn)),
        ref && item(t('files.copyPath'), () => this.withPath(ref.dir, entry.name, copyToClipboard)),
        actions.includes('rename') && item(t('common.rename'), () => this.nameDialog(path, entry, ref)),
        ref && valid && item(t('files.moveTo'), () => this.actions.pick('move', [managed])),
        ref && valid && item(t('files.copyTo'), () => this.actions.pick('copy', [managed])),
        ref && valid && item(t('files.compress'), () => this.actions.zip([managed])),
        ref && archive && item(t('files.extract'), () => this.actions.extract(managed)),
        ref && valid && this.content?.ready && item(t('files.send'), () => sendToComputer(this, [managed])),
        ref && actions.includes('delete') && item(t('files.delete'), () => this.actions.remove([managed]), { danger: true }),
      ];
    });
    const activate = preview ? () => this.preview.show(managed) : actions.includes('open') ? open
      : this.openable(managed) ? () => this.openDefault(managed.ref) : null;
    const label = entryOpen(name, event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) this.toggle(checkbox, event.shiftKey);
      else activate?.();
    });
    // Beside the name: where a link leads, or where a search found it.
    const beside = search ? crumbs(path).map(({ label }) => label).join(' › ') : entry.target === undefined ? '' : `→ ${displayName(entry.target)}`;
    const drive = this.roots && !search;
    const checkbox = managed && h('input', { class: 'files-check', type: 'checkbox',
      disabled: !managed.ref, onclick: event => this.toggle(checkbox, event.shiftKey) });
    if (checkbox) checkbox.managed = managed;
    const modified = cell('modified'), created = cell('created'), type = cell('type');
    const size = cell('size', '', { numeric: true }), attributes = cell('attributes'), meta = h('div', { class: 'files-meta' });
    const row = h('div', { class: managed ? 'list-row dense files-row sel' : 'list-row dense files-row', role: 'listitem', 'data-cells': '' },
      checkbox && h('label', { class: 'files-select' }, checkbox),
      h('div', { class: 'files-label', 'data-column': 'name' }, this.preview.marker(managed, entryIcon(entry.kind, name)), label,
        beside ? h('span', { class: 'files-beside', title: beside }, h('bdi', {}, beside)) : null),
      modified, created, type, size, attributes,
      cell('mode', entry.mode === undefined ? '' : permissions(entry)), cell('owner', entry.owner === undefined ? '' : safeText(entry.owner)),
      meta, this.roots ? null : menu.el);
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

  selectedRows() { return [...this.selected.values()]; }

  entries() { return [...this.rows.querySelectorAll('.files-check:enabled')]; }

  select(box, checked) {
    box.checked = checked;
    box.closest('.files-row')?.classList.toggle('selected', checked);
    if (checked) this.selected.set(box, box.managed);
    else this.selected.delete(box);
  }

  replaceSelection(boxes) {
    for (const box of this.selected.keys()) this.select(box, false);
    for (const box of boxes) this.select(box, true);
    this.renderSelection();
  }

  toggle(box, range) {
    if (!box || box.disabled) return;
    if (range && this.anchor && this.rows.contains(this.anchor)) {
      const boxes = this.entries(), a = boxes.indexOf(this.anchor), b = boxes.indexOf(box);
      this.replaceSelection(boxes.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else {
      this.anchor = box;
      this.select(box, !this.selected.has(box));
      this.renderSelection();
    }
  }

  selectionKey(event) {
    if (event.target.closest('.menu, textarea, input:not(.files-check), [contenteditable]')) return;
    const { key, target } = event;
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'a') this.replaceSelection(this.entries());
    else if (key === 'Escape' && this.selected.size) this.clearSelection();
    else if (event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(key)) {
      const box = target.closest('.files-row')?.querySelector('.files-check:enabled');
      if (!box) return;
      const boxes = this.entries();
      const next = boxes[boxes.indexOf(box) + (key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      this.anchor ??= box;
      this.toggle(next, true);
      next.closest('.files-row').querySelector('.entry-open').focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  clearSelection() {
    this.anchor = null;
    this.replaceSelection([]);
  }

  transferable(rows) {
    return rows.length > 0 && rows.every((row) => ['file', 'folder'].includes(row.entry.kind));
  }

  renderSelection() {
    const rows = this.selectedRows();
    this.selection.hidden = !rows.length;
    if (!rows.length) return;
    const sum = rows.reduce((size, { entry }) => entry.kind === 'file' ? size + entry.size : size, 0);
    const total = fmtSize(sum);
    const valid = this.transferable(rows);
    const summary = t('files.selected', { n: numberText(rows.length), size: total });
    const options = [
      ['download', () => this.actions.download(rows), valid && (rows.length === 1 && rows[0].entry.kind === 'file'
        ? this.transfers.ready : this.content?.ready)],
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
      { imageSize: shareImage ? entry.size : undefined, signal });
  }

  previewResolved({ dir, row }) {
    row.ref = { dir, entry: row.entry.name, stamp: row.stamp };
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

  // Opened on the computer by its own program, then shown on its desktop.
  async openDefault(ref) {
    try {
      await this.manager.request('open_default', { entry: ref });
      this.showDesktop?.();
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
    this.loading.end();
    this.notice.textContent = text;
    this.notice.hidden = !text;
    this.empty.hidden = !empty;
  }

  fail() {
    this.showNotice(t('files.disconnected'));
    this.update();
  }

  destroy() {
    this.size.disconnect();
    this.cancelSearch();
    this.clearSelection();
    this.editor.close({ discard: true });
    this.preview.reset();
    this.detach();
    this.observer.disconnect();
    this.entryMenu?.close();
    this.menu.close();
    this.fail();
  }
}
