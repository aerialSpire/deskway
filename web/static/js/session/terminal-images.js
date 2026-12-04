import { h, openFilePicker } from '../dom.js';
import { t } from '../i18n.js';
import { CAPS } from '../proto.js';

const LIMIT = 20 * 1024 * 1024;
const MAX_EDGE = 2000;
const EXTENSION = /\.(png|jpe?g|gif|webp)$/i;
const MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
let namePrefix;
let imageSequence = 0;

export function imageSize(width, height) {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

async function resize(file, type) {
  if (type === 'image/gif' || file.type === 'image/gif') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const { width, height } = bitmap;
      if (Math.max(width, height) <= MAX_EDGE) return file;
      const canvas = h('canvas');
      [canvas.width, canvas.height] = imageSize(width, height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
      return blob?.type === type ? blob : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

export class TerminalImages {
  constructor(view) {
    this.view = view;
    this.s = view.s;
    this.picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.png,.jpg,.jpeg,.gif,.webp',
      onchange: () => {
        const pick = this.pick;
        this.pick = null;
        const files = [...this.picker.files];
        this.picker.value = '';
        if (!pick?.cancelled) this.upload(files, false, pick?.preparation);
      },
      oncancel: () => {
        this.pick?.preparation?.finish();
        this.pick = null;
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
    return h('button', { class: 'btn on-dark compact kb-action', type: 'button', hidden: !this.supported,
      onclick: () => {
        if (!this.supported) return;
        this.pick?.preparation?.finish();
        const pick = this.pick = {};
        openFilePicker(this.picker, () => {
          if (this.pick === pick && !pick.cancelled && this.ready) pick.preparation = this.prepare();
        });
      },
    }, t('terminal.images'));
  }

  fromClipboard(data) {
    if (!this.landscape) return false;
    const files = [...(data?.files ?? [])].filter((file) => Object.hasOwn(MIME, file.type));
    if (!files.length) return false;
    this.upload(files, true);
    return true;
  }

  prepare() {
    const { transfers } = this.s.workspace;
    const finish = (detail, tone) => {
      if (!this.batches.delete(preparation)) return false;
      if (detail) task.finish(detail, tone);
      else task.remove();
      return true;
    };
    const cancel = () => {
      const detail = this.pick?.preparation === preparation ? null : t('files.transfer.cancelled');
      if (finish(detail) && preparation.batch) transfers.cancelBatch(preparation.batch);
    };
    const task = transfers.operation(t('terminal.images'), cancel, t('terminal.imagePreparing'));
    const preparation = { transfers, task, finish, cancel };
    this.batches.add(preparation);
    return preparation;
  }

  async upload(files, clipboard = false, preparation) {
    if (preparation && !this.batches.has(preparation)) return;
    // Keep names distinct across batches in the same second.
    const now = new Date();
    const two = (n) => String(n).padStart(2, '0');
    const prefix = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
      + `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
    if (prefix !== namePrefix) {
      namePrefix = prefix;
      imageSequence = 0;
    }
    const candidates = [];
    let other = false;
    for (const file of files) {
      const ext = (clipboard ? MIME[file.type] : EXTENSION.exec(file.name)?.[1])?.toLowerCase();
      if (!ext) other = true;
      else candidates.push({ file, type: `image/${ext === 'jpg' ? 'jpeg' : ext}`,
        name: `${prefix}-${++imageSequence}.${ext}` });
    }
    if (other) this.s.note(t('terminal.imageUseFiles'));
    if (!candidates.length || !this.ready) {
      if (candidates.length) this.s.note(t('files.disconnected'));
      preparation?.finish();
      return;
    }

    const { stream } = this.view;
    const { manager } = this.s.workspace.files;
    preparation ??= this.prepare();
    const { cancel, finish, task, transfers } = preparation;
    try {
      const images = [];
      let large = false;
      for (const { file, type, name } of candidates) {
        const image = await resize(file, type);
        if (!this.batches.has(preparation)) return;
        if (image.size > LIMIT) large = true;
        else images.push(new File([image], name, { type: image.type }));
      }
      if (large) this.s.note(t('terminal.imageTooLarge'));
      if (!images.length) { finish(); return; }
      if (!this.ready || this.s.workspace.files.manager !== manager) throw new Error();
      const { dir, absolute } = await manager.request('image_cache', {}, 'image_cache_dir');
      if (!this.batches.has(preparation)) return;
      if (!this.ready || this.s.workspace.files.manager !== manager) throw new Error();
      const separator = this.s.device.os === 'windows' ? '\\' : '/';
      const paths = images.map(({ name }) => {
        const path = absolute + separator + name;
        return path.includes(' ') ? `"${path}"` : path;
      }).join(' ');
      let done = 0;
      const batch = preparation.batch = { complete: (problem) => {
        if (!this.batches.has(preparation)) return;
        if (problem) {
          if (problem === 'cancelled') cancel();
          else if (finish(t('terminal.imageUploadFailed'), 'bad')) transfers.cancelBatch(batch);
          return;
        }
        const detail = t('terminal.imageUploadProgress', { done: ++done, total: images.length });
        if (done < images.length) { task.update(detail); return; }
        finish(t('terminal.imageSent'), 'ok');
        if (this.view.stream !== stream || !this.view.terminalVisible) return;
        if (this.view.compose.opened) this.view.compose.insert(paths);
        else this.view.paste(paths);
      } };
      transfers.uploadTree(images.map((file) => ({ file, path: dir.path, stamp: dir.stamp })), batch);
    } catch {
      finish(t('terminal.imageUploadFailed'), 'bad');
    }
  }

  cancel() {
    for (const { cancel } of this.batches) cancel();
    if (this.pick) this.pick.cancelled = true;
  }
}
