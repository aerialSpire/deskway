// A paged directory in the data-only session.
import { h, emptyState } from '../dom.js';
import { dialog, formDialog, shownError } from '../dialogs.js';
import { t } from '../i18n.js';
import { CAPS, BrowseMsg as Msg, BROWSE_MAX_BYTES, validate } from '../proto.js';
import { dropdown, moreButton } from '../views/menu.js';
import { crumbs, decodeName, displayName, entryActions, permissions, safeText } from './file-listing.js';
import { FileManager } from './file-manager.js';
import { FileContent } from './file-content.js';
import { FilePreview } from './file-preview.js';
import { FileActions } from './file-actions.js';
import { FileEditor } from './file-editor.js';
import { sendToComputer } from './file-relay.js';
import { droppedTree, folderTargets, pickedTree } from './folder-upload.js';

const bytes = new Intl.NumberFormat(undefined, { style: 'unit', unit: 'byte', unitDisplay: 'short' });
const modified = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const number = new Intl.NumberFormat();
const button = (label, action) => h('button', { class: 'btn compact', type: 'button', onclick: action }, label);

export class FilesView {
  constructor(s, transfers) {
    this.s = s;
    this.transfers = transfers;
    this.selected = new Map();
    this.actions = new FileActions(this);
    this.editor = new FileEditor(this);
    this.selection = h('div', { class: 'files-selbar', hidden: true });
    this.path = undefined;
    this.generation = 0;
    this.sort = { by: 'name', direction: 'asc' };
    this.hidden = false;
    this.notice = h('p', { class: 'notice', role: 'status', hidden: true });
    this.breadcrumbs = h('nav', { class: 'files-path', 'aria-label': t('files.path') });
    this.picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
      if (this.uploadPath && this.transfers.ready) {
        this.transfers.uploadTree(Array.from(this.picker.files, (file) => ({
          path: this.uploadPath, stamp: this.uploadStamp, file,
        })));
      }
      this.uploadPath = this.uploadStamp = undefined;
      this.picker.value = '';
    } });
    this.upload = button(t('files.upload'), () => {
      this.uploadPath = this.path;
      this.uploadStamp = this.dir?.stamp;
      this.picker.click();
    });
    this.refresh = button(t('files.refresh'), () => this.open(this.path));
    this.menu = dropdown('files:bar', moreButton(t('files.actions')), (item) => [
      item(t('files.home'), () => this.open()),
      this.listed && !this.roots && item(t('files.mkdir'), () => this.enqueue(() => this.nameDialog(this.path))),
      this.manager?.ready && item(t('files.showHidden'), () => {
        this.hidden = !this.hidden;
        this.open(this.path);
      }, { checked: this.hidden }),
      this.dir && this.transferable(this.selectedRows()) && item(t('files.compress'), () => this.actions.zip(this.selectedRows())),
      this.content?.ready && this.transferable(this.selectedRows()) && item(t('files.send'), () => sendToComputer(this, this.selectedRows())),
    ]);
    this.rows = h('div', { role: 'list' });
    this.tail = h('div', { 'aria-hidden': 'true' });
    this.empty = emptyState(t('files.empty'));
    this.empty.setAttribute('role', 'status');
    this.list = h('div', { class: 'files-list' }, this.rows, this.tail, this.empty);
    this.el = h('section', { class: 'files-surface', tabindex: '-1', 'aria-label': t('files.label'), hidden: true },
      h('div', { class: 'files-bar' }, this.breadcrumbs, this.upload, this.refresh, this.menu.el, this.picker),
      this.selection, this.notice, this.list);
    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) this.next();
    }, { root: this.list, rootMargin: '120px' });
    this.list.addEventListener('scroll', () => this.entryMenu?.close(), { passive: true });
    this.bindDrop();
    this.drawPath();
    this.showNotice(t('common.loading'));
    this.update();
  }

  applyManagerCaps(pc) {
    if (!this.s.hasCap(CAPS.FILE_MANAGER) || this.manager) return;
    const manager = new FileManager(pc.createDataChannel(CAPS.FILE_MANAGER), () => {
      if (this.manager !== manager) return;
      this.managerChanged();
    });
    this.manager = manager;
    if (this.s.hasCap(CAPS.FILE_CONTENT) && this.s.hasCap(CAPS.FILE_TRANSFER)) {
      this.contentPC = pc;
      this.createContent();
    }
  }

  createContent() {
    const channel = this.contentPC.createDataChannel(CAPS.FILE_CONTENT);
    const content = new FileContent(channel);
    this.content = content;
    channel.addEventListener('open', () => {
      if (this.content === content) this.renderSelection();
    });
    channel.addEventListener('close', () => {
      if (this.content !== content) return;
      this.content = null;
      this.preview?.reset();
      this.renderSelection();
    });
    return content;
  }

  async openContent() {
    if (!this.contentPC || !this.manager?.ready) throw shownError('files.disconnected');
    const content = this.content;
    return (content?.ready || content?.channel.readyState === 'connecting' ? content : this.createContent()).opened();
  }

  managerChanged() {
    if (this.manager.ready) this.installManagerControls();
    this.drawPath();
    if (this.started) this.open(this.path);
    this.update();
    this.transfers.next();
  }

  installManagerControls() {
    if (this.preview) return;
    this.preview = new FilePreview(this);
    this.footer = h('footer', { class: 'files-foot', hidden: true });
    this.searchInput = h('input', { class: 'input', type: 'search', 'aria-label': t('files.search') });
    this.searchInput.addEventListener('input', () => this.searchInputChanged());
    this.searchBar = h('div', { class: 'files-search', hidden: true }, this.searchInput,
      button(t('common.close'), () => this.open(this.path)));
    this.searchButton = button(t('files.search'), () => {
      this.searchBar.hidden = false;
      this.searchInput.placeholder = t('files.searchHere', { folder: this.path.length ? displayName(this.path.at(-1)) : '/' });
      this.searchInput.focus();
    });
    this.sortButton = button(this.sortLabel(), () => {});
    this.sortMenu = dropdown('files:sort', this.sortButton, (item) =>
      ['name', 'size', 'modified'].flatMap((by) => ['asc', 'desc'].map((direction) =>
        item(this.sortLabel({ by, direction }), () => {
          this.sort = { by, direction };
          this.sortButton.textContent = this.sortLabel();
          this.open(this.path);
        }, { checked: this.sort.by === by && this.sort.direction === direction }))));
    this.placesMenu = dropdown('files:places', button(t('files.places'), () => {}), (item) => [
      ...(this.places || []).map(({ path, kind, volume }) => item(kind === 'drive'
        ? this.space(volume) || displayName(path[0])
        : t(kind === 'home' ? 'files.home' : `files.place.${kind}`), () => this.open(path))),
      item(t('files.enterPath'), () => this.pathDialog()),
    ], { floating: true });
    this.manager.request('places', {}, 'places').then(({ items }) => { this.places = items; }).catch(() => {});
    this.folderPicker = h('input', { type: 'file', multiple: true, webkitdirectory: '', hidden: true, onchange: () => {
      const dir = this.folderUploadDir;
      const files = Array.from(this.folderPicker.files);
      this.folderPicker.value = '';
      if (dir && files.length) this.uploadFolder(dir, () => pickedTree(files));
    } });
    this.uploadMenu = dropdown('files:upload', button(t('files.upload'), () => {}), (item) => [
      item(t('files.uploadFiles'), () => this.upload.click()),
      item(t('files.uploadFolder'), () => {
        this.folderUploadDir = this.dir;
        this.folderPicker.click();
      }),
    ]);
    const bar = this.breadcrumbs.parentElement;
    bar.classList.add('files-bar-managed');
    bar.insertBefore(this.searchButton, this.upload);
    bar.insertBefore(this.sortMenu.el, this.upload);
    bar.insertBefore(this.uploadMenu.el, this.upload);
    bar.append(this.folderPicker);
    this.el.insertBefore(this.searchBar, this.notice);
    this.el.append(this.footer, this.preview.el);
  }

  sortLabel({ by, direction } = this.sort) {
    return `${t(`files.sort.${by}`)} ${direction === 'asc' ? '↑' : '↓'}`;
  }

  pathDialog() {
    const input = h('input', { class: 'input', required: true });
    formDialog(t('files.enterPath'), null, [h('label', { class: 'field-label' }, t('files.path'), input)],
      t('files.open'), async () => {
        const { dir } = await this.manager.request('resolve_dir', { text: input.value }, 'directory');
        await this.open(dir.path);
      });
  }

  space(volume) {
    if (volume?.free === undefined) return '';
    return t(volume.total === undefined ? 'files.free' : 'files.freeTotal', {
      label: safeText(volume.label), free: bytes.format(volume.free), total: bytes.format(volume.total ?? 0),
    });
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
    const task = this.transfers.operation(t('files.uploadFolder'), () => {
      cancelled = true;
      this.transfers.cancelBatch(batch);
      task.finish(t('files.transfer.cancelled'));
    });
    task.update(t('common.loading'));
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
      task.finish(error.message === 'limit' ? t('files.error.limit') : error.message, 'bad');
    }
  }

  searchInputChanged() {
    this.cancelSearch();
    this.clearSelection();
    const query = this.searchInput.value.trim();
    if (!query) { this.open(this.path); return; }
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
    search.task?.finish(t('files.transfer.cancelled'));
    if (search.job !== undefined) void this.manager.request('job_cancel', { job: search.job }).catch(() => {});
  }

  async runSearch(search) {
    const manager = this.manager;
    search.task = this.transfers.operation(t('files.search'), () => this.open(this.path));
    search.task.update(t('common.loading'));
    try {
      this.cursor = undefined;
      this.rows.replaceChildren();
      this.preview.reset();
      this.showNotice(t('common.loading'));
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
        const progress = t('files.searchCount', { found: number.format(update.counts.items), checked: number.format(update.counts.checked) });
        const status = update.stop ? `${progress} · ${t(`files.searchStop.${update.stop}`)}` : progress;
        this.showNotice(status);
        if (update.state !== 'running') {
          search.task.finish(status);
          break;
        }
        search.task.update(status);
      }
      search.job = undefined;
    } catch (error) {
      search.task.finish(error.message, 'bad');
      if (this.search === search) this.showNotice(error.message);
    }
  }

  attach(channel) {
    this.channel = channel;
    channel.addEventListener('open', () => {
      if (this.channel !== channel) return;
      if (this.started) this.open(this.path);
      this.update();
    });
    channel.addEventListener('message', ({ data }) => {
      if (this.channel === channel) this.receive(data);
    });
    channel.addEventListener('close', () => {
      if (this.channel !== channel) return;
      this.fail();
      if (!this.el.hidden) this.s.firstContent();
    });
  }

  detach() {
    this.cancelSearch();
    this.clearSelection();
    this.editor.close();
    this.preview?.reset();
    this.manager?.close();
    this.content?.channel.close();
    this.manager = this.content = null;
    this.contentPC = null;
    this.channel = null;
    this.fail();
  }

  get ready() { return this.channel?.readyState === 'open' && this.s.connected; }

  get canUpload() { return this.ready && this.listed && !this.roots && this.transfers.ready; }

  bindDrop() {
    const files = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    this.el.addEventListener('dragover', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.canUpload ? 'copy' : 'none';
    });
    this.el.addEventListener('drop', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      if (!this.canUpload) return;
      const items = [...e.dataTransfer.items].filter((item) => item.kind === 'file');
      if (this.manager?.ready && this.dir) {
        const roots = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
        const files = [...e.dataTransfer.files];
        this.uploadFolder(this.dir, () => droppedTree(roots, files));
        return;
      }
      const dropped = items.filter((item) => !item.webkitGetAsEntry?.()?.isDirectory)
        .map((item) => item.getAsFile()).filter(Boolean);
      this.transfers.upload(this.path, dropped);
    });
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
    this.upload.hidden = !this.s.hasCap(CAPS.FILE_TRANSFER);
    this.upload.disabled = !this.canUpload;
    this.refresh.disabled = !ready;
    if (this.preview) {
      const enhanced = this.manager?.ready;
      this.searchButton.hidden = !enhanced;
      this.searchButton.disabled = !this.dir;
      this.sortMenu.el.hidden = !enhanced;
      this.uploadMenu.el.hidden = !enhanced || !this.s.hasCap(CAPS.FILE_TRANSFER);
      this.uploadMenu.el.querySelector('button').disabled = !this.canUpload;
      if (!this.uploadMenu.el.hidden) this.upload.hidden = true;
    }
    this.menu.el.querySelector('button').disabled = !ready;
    if (!ready) this.observer.disconnect();
    if (this.el.hidden || !ready || this.queue) return;
    if (!this.started) this.open();
    else if (this.cursor) this.observer.observe(this.tail);
  }

  show(visible) {
    this.el.hidden = !visible;
    if (!visible) {
      this.observer.disconnect();
      this.entryMenu?.close();
      this.menu.close();
    }
    this.update();
  }

  drawPath() {
    const items = crumbs(this.path || []);
    const places = this.manager?.ready && this.placesMenu;
    this.breadcrumbs.replaceChildren(...(places ? [places.el] : []), ...items.flatMap(({ label, path }, i) => [
      i || places ? h('span', { 'aria-hidden': 'true' }, '›') : null,
      h('button', {
        class: 'btn text compact', type: 'button', title: label,
        'aria-current': i === items.length - 1 && this.path ? 'location' : null,
        onclick: () => this.open(path),
      }, h('bdi', {}, label)),
    ].filter(Boolean)));
    this.breadcrumbs.scrollLeft = this.breadcrumbs.scrollWidth;
  }

  open(path) {
    this.cancelSearch();
    return this.enqueue(() => this.loadFolder(path));
  }

  async loadFolder(path, { keepContent = false } = {}) {
    this.started = true;
    this.generation++;
    this.path = path;
    this.listed = false;
    this.dir = undefined;
    this.cancelSearch();
    this.clearSelection();
    if (keepContent) this.preview?.resetThumbnails();
    else {
      this.editor.close();
      this.preview?.reset();
    }
    if (this.searchBar) this.searchBar.hidden = true;
    if (this.footer) this.footer.hidden = true;
    this.upload.disabled = true;
    this.cursor = undefined;
    this.entryMenu?.close();
    this.list.scrollTop = 0;
    this.rows.replaceChildren();
    this.drawPath();
    this.update();
    this.showNotice(t('common.loading'));
    await this.load();
  }

  next() {
    if (this.ready && !this.queue && !this.search && this.cursor && !this.el.hidden) return this.enqueue(() => this.load(this.cursor), true);
  }

  async load(cursor) {
    const generation = this.generation;
    try {
      const manager = this.manager?.ready && this.manager;
      const result = manager
        ? await manager.request('list', { path: this.path, cursor, sort: this.sort, hidden: this.hidden, folders_only: false }, 'listing')
        : await this.request({ t: Msg.LIST, path: this.path, cursor }, Msg.LISTING);
      if (generation !== this.generation) return;
      if (!cursor) {
        this.path = manager ? (result.dir?.path || []) : result.path;
        this.dir = result.dir;
        this.lastFolder = crumbs(this.path || []).at(-1)?.label;
        this.listed = true;
        this.roots = result.roots === true;
        this.drawPath();
      }
      this.cursor = result.cursor;
      this.rows.append(...(manager ? result.rows.map((row) => this.row(row.entry, row, result.dir))
        : result.entries.map((entry) => this.row(entry))));
      if (manager) {
        const space = this.space(result.volume);
        this.footer.replaceChildren(h('span', { class: 'space' }, space),
          t('files.items', { n: number.format(result.count) }));
        this.footer.hidden = false;
      }
      this.showNotice('', { empty: !this.cursor && !this.rows.childElementCount });
    } catch (error) {
      if (generation !== this.generation) return;
      this.cursor = undefined;
      if (cursor && error.why === 'stale') { await this.loadFolder(this.path); return; }
      this.showNotice(error.message);
    }
    if (!this.el.hidden) this.s.firstContent();
  }

  row(entry, managed, dir, search = false) {
    const name = displayName(entry.name);
    const actions = this.roots && !search ? ['open'] : entryActions(entry);
    const path = dir?.path || this.path;
    const preview = managed?.preview && this.contentPC;
    if (managed && dir) managed.ref = { dir, entry: entry.name, stamp: managed.stamp };
    const open = () => this.open([...path, entry.name]);
    const menu = dropdown(Symbol(), moreButton(t('files.entryActions', { name })), (item) => {
      this.entryMenu = menu;
      const ref = managed?.ref;
      const valid = entry.kind === 'file' || entry.kind === 'folder';
      const downloadable = entry.kind === 'file' ? this.transfers.ready : entry.kind === 'folder' && this.content?.ready;
      const archive = entry.kind === 'file' && /[.]zip$/i.test(decodeName(entry.name).value || '');
      return [
        actions.includes('open') && item(t('files.open'), open),
        preview && item(t('files.preview'), () => this.preview.show(managed)),
        ref && this.editable(managed) && item(t('files.edit'), () => this.editor.open(managed)),
        downloadable && item(t('files.download'), () => ref ? this.actions.download([managed]) : this.download(entry, path)),
        this.openable(managed) && item(t('files.openDefault'), () => this.openDefault(ref)),
        actions.includes('rename') && item(t('common.rename'), () => this.nameDialog(path, entry, ref)),
        ref && valid && item(t('files.moveTo'), () => this.actions.pick('move', [managed])),
        ref && valid && item(t('files.copyTo'), () => this.actions.pick('copy', [managed])),
        ref && valid && item(t('files.compress'), () => this.actions.zip([managed])),
        ref && archive && item(t('files.extract'), () => this.actions.extract(managed)),
        ref && valid && this.content?.ready && item(t('files.send'), () => sendToComputer(this, [managed])),
        actions.includes('delete') && item(t('files.delete'),
          () => ref ? this.actions.remove([managed]) : this.confirmDelete(path, entry, name), { danger: true }),
      ];
    }, { floating: true });
    const nameText = h('bdi', {}, name);
    const label = actions.includes('open') || preview
      ? h('button', { class: 'btn text files-name', type: 'button', title: name, onclick: preview ? () => this.preview.show(managed) : open }, nameText)
      : h('span', { class: 'files-name', title: name }, nameText);
    const target = entry.target === undefined ? '' : displayName(entry.target);
    const checkbox = managed && h('input', { class: 'files-check', type: 'checkbox',
      'aria-label': t('files.selectEntry', { name }), disabled: !managed.ref,
      onchange: () => {
        if (checkbox.checked) this.selected.set(managed.ref.stamp, { row: managed, checkbox });
        else this.selected.delete(managed.ref.stamp);
        row.classList.toggle('on', checkbox.checked);
        this.renderSelection();
      } });
    const row = h('div', { class: managed ? 'files-row sel' : 'files-row', role: 'listitem' }, checkbox,
      h('div', { class: 'files-label' }, this.preview?.marker(managed) || h('span', { class: `files-mark ${entry.kind}`, 'aria-hidden': 'true' }), label,
        target ? h('span', { class: 'files-target', title: target }, '→ ', h('bdi', {}, target)) : null),
      h('div', { class: 'files-meta' }, search ? [crumbs(path).map(({ label }) => label).join(' › '), ' · '] : null,
        t(`files.kind.${entry.kind}`), ' · ', bytes.format(entry.size),
        entry.modified === undefined ? null : [' · ', modified.format(entry.modified * 1000)]),
      h('div', { class: 'files-mode' },
        entry.attributes?.map((attribute) => t('files.attribute.' + attribute)).join(' · ')
          ?? (entry.mode === undefined ? '' : permissions(entry)),
        entry.owner === undefined ? null : ['  ', h('bdi', {}, safeText(entry.owner))]),
      this.roots ? null : menu.el);
    return row;
  }

  selectedRows() { return Array.from(this.selected.values(), ({ row }) => row); }

  clearSelection() {
    for (const { checkbox } of this.selected.values()) {
      checkbox.checked = false;
      checkbox.parentElement?.classList.remove('on');
    }
    this.selected.clear();
    this.renderSelection();
  }

  transferable(rows) {
    return rows.length > 0 && rows.every((row) => ['file', 'folder'].includes(row.entry.kind));
  }

  renderSelection() {
    const rows = this.selectedRows();
    this.selection.hidden = !rows.length;
    if (!rows.length) return;
    const sum = rows.reduce((size, { entry }) => entry.kind === 'file' ? size + entry.size : size, 0);
    const total = bytes.format(sum);
    const valid = this.transferable(rows);
    const summary = t('files.selected', { n: number.format(rows.length), size: total });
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
    return !!this.contentPC && row?.preview === 'text' && row.entry.size <= 1024 * 1024;
  }

  download(entry, path, stamp) {
    const name = displayName(entry.name);
    this.transfers.download(path, entry.name, name, decodeName(entry.name).value ?? name, this.s.hasCap(CAPS.FILE_CONTENT), stamp);
  }

  openable(row) {
    return !!row?.ref && row.open_default === true;
  }

  async openDefault(ref) {
    try { await this.manager.request('open_default', { entry: ref }); }
    catch (error) { this.showNotice(error.message); }
  }

  nameDialog(path, entry, ref) {
    if (!this.ready || !path) return;
    const seed = entry ? decodeName(entry.name).value : '';
    const input = h('input', { class: 'input', value: seed && seed === safeText(seed) ? seed : '', required: true });
    formDialog(t(entry ? 'common.rename' : 'files.mkdir'), null,
      [h('label', { class: 'field-label' }, t('common.name'), input)], t('common.save'), async () => {
        if (entry && input.value === seed) return;
        if (this.manager?.ready && (ref || !entry && this.dir)) {
          if (ref) await this.manager.request('rename', { entry: ref, name: input.value });
          else await this.manager.request('mkdir', { dir: this.dir, name: input.value }, 'directory');
          await this.open(this.path);
          return;
        }
        const message = entry
          ? { t: Msg.RENAME, path, entry: entry.name, name: input.value }
          : { t: Msg.MKDIR, path, name: input.value };
        await this.change(message);
      });
    input.select();
  }

  confirmDelete(path, entry, name) {
    if (!this.ready) return;
    dialog(t('files.delete'), h('p', { class: 'files-confirm' }, t('files.confirmDelete', { name })), [
      { label: t('common.cancel') },
      { label: t('files.delete'), danger: true, run: async () => {
        try {
          await this.change({ t: Msg.DELETE, path, entry: entry.name });
        } catch (e) { this.showNotice(e.message); }
      } },
    ]);
  }

  change(message) {
    return this.enqueue(async () => {
      await this.request(message, Msg.CHANGED);
      await this.loadFolder(message.path);
    });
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

  request(message, expects) {
    if (!this.ready) return Promise.reject(shownError('files.disconnected'));
    return new Promise((resolve, reject) => {
      try {
        this.channel.send(JSON.stringify(message));
        this.pending = { expects, resolve, reject };
      } catch {
        reject(shownError('files.disconnected'));
      }
    });
  }

  receive(data) {
    const pending = this.pending;
    this.pending = null;
    if (!pending) return;
    let reply;
    if (typeof data === 'string' && data.length <= BROWSE_MAX_BYTES) {
      try { reply = JSON.parse(data); } catch { /* invalid reply */ }
    }
    if (validate('browse', reply)) pending.reject(shownError('files.error.io'));
    else if (reply.t === Msg.ERROR) pending.reject(shownError(`files.error.${reply.why}`));
    else if (reply.t === pending.expects) pending.resolve(reply);
    else pending.reject(shownError('files.error.io'));
  }

  showNotice(text, { empty = false } = {}) {
    this.notice.textContent = text;
    this.notice.hidden = !text;
    this.empty.hidden = !empty;
  }

  fail() {
    this.pending?.reject(shownError('files.disconnected'));
    this.pending = null;
    this.showNotice(t('files.disconnected'));
    this.update();
  }

  destroy() {
    this.cancelSearch();
    this.clearSelection();
    this.editor.close({ discard: true });
    this.preview?.reset();
    this.manager?.close();
    this.content?.channel.close();
    this.observer.disconnect();
    this.entryMenu?.close();
    this.menu.close();
    this.fail();
  }
}
