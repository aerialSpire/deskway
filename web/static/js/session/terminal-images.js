import { h } from '../dom.js';
import { t } from '../i18n.js';
import { CAPS } from '../proto.js';

const LIMIT = 20 * 1024 * 1024;
const EXTENSION = /\.(png|jpe?g|gif|webp)$/i;
const MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
let namePrefix;
let imageSequence = 0;

export class TerminalImages {
  constructor(view) {
    this.view = view;
    this.s = view.s;
    this.picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.png,.jpg,.jpeg,.gif,.webp',
      onchange: () => {
        this.upload([...this.picker.files]);
        this.picker.value = '';
      },
    });
    this.batches = new Set();
  }

  bind() {
    const isFileDrop = (e) => this.landscape && e.dataTransfer?.types.includes('Files');
    this.view.el.addEventListener('dragover', (e) => {
      if (!isFileDrop(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.ready ? 'copy' : 'none';
    });
    this.view.el.addEventListener('drop', (e) => {
      if (!isFileDrop(e)) return;
      e.preventDefault();
      this.upload([...e.dataTransfer.files]);
    });
  }

  get landscape() { return this.s.osk.orientation() === 'landscape'; }
  get supported() {
    return this.s.caps ? this.s.hasCap(CAPS.WORKSPACE) : this.s.device.caps?.includes(CAPS.WORKSPACE);
  }
  get ready() {
    const workspace = this.s.workspace;
    return this.supported && this.view.controlsReady && !this.s.blocked
      && workspace?.files.manager?.ready && workspace.transfers.ready;
  }

  button() {
    return h('button', { class: 'kb-action', type: 'button', hidden: !this.supported,
      onclick: () => { if (this.supported) this.picker.click(); },
    }, t('terminal.images'));
  }

  fromClipboard(data) {
    if (!this.landscape) return false;
    const files = [...(data?.files ?? [])].filter((file) => Object.hasOwn(MIME, file.type));
    if (!files.length) return false;
    this.upload(files, true);
    return true;
  }

  async upload(files, clipboard = false) {
    // Keep names distinct across batches in the same second.
    const now = new Date();
    const two = (n) => String(n).padStart(2, '0');
    const prefix = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
      + `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
    if (prefix !== namePrefix) {
      namePrefix = prefix;
      imageSequence = 0;
    }
    const images = [];
    let other = false;
    let large = false;
    for (const file of files) {
      const ext = (clipboard ? MIME[file.type] : EXTENSION.exec(file.name)?.[1])?.toLowerCase();
      if (!ext) other = true;
      else if (file.size > LIMIT) large = true;
      else images.push(new File([file], `${prefix}-${++imageSequence}.${ext}`, { type: file.type }));
    }
    if (other) this.s.note(t('terminal.imageUseFiles'));
    if (large) this.s.note(t('terminal.imageTooLarge'));
    if (!images.length) return;
    if (!this.ready) { this.s.note(t('files.disconnected')); return; }

    const { stream } = this.view;
    const { files: { manager }, transfers } = this.s.workspace;
    let done = 0;
    let paths;
    const finish = (message, tone) => {
      if (!this.batches.delete(cancel)) return false;
      task.finish(message, tone);
      return true;
    };
    const cancel = () => {
      if (finish(t('files.transfer.cancelled'))) transfers.cancelBatch(batch);
    };
    const batch = { complete: (problem) => {
      if (!this.batches.has(cancel)) return;
      if (problem) {
        if (problem === 'cancelled') cancel();
        else if (finish(t('terminal.imageUploadFailed'), 'bad')) transfers.cancelBatch(batch);
        return;
      }
      const detail = t('terminal.imageUploadProgress', { done: ++done, total: images.length });
      if (done < images.length) { task.update(detail); return; }
      finish(detail, 'ok');
      if (this.view.stream !== stream || !this.view.terminalVisible) return;
      if (this.view.compose.opened) this.view.compose.insert(paths);
      else this.view.paste(paths);
    } };
    const task = transfers.operation(t('terminal.images'), cancel);
    this.batches.add(cancel);
    task.update(t('common.loading'));
    try {
      const { dir, absolute } = await manager.request('image_cache', {}, 'image_cache_dir');
      if (!this.batches.has(cancel)) return;
      if (!this.ready || this.s.workspace.files.manager !== manager) throw new Error();
      const separator = this.s.device.os === 'windows' ? '\\' : '/';
      paths = images.map(({ name }) => {
        const path = absolute + separator + name;
        return path.includes(' ') ? `"${path}"` : path;
      }).join(' ');
      transfers.uploadTree(images.map((file) => ({ file, path: dir.path, stamp: dir.stamp })), batch);
    } catch {
      finish(t('terminal.imageUploadFailed'), 'bad');
    }
  }

  cancel() { for (const cancel of this.batches) cancel(); }
}
