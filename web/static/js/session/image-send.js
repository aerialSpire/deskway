import { h, openFilePicker } from '../dom.js';
import { t } from '../i18n.js';
import { FileTransfers } from './file-transfers.js';

const LIMIT = 20 * 1024 * 1024;
const MAX_EDGE = 2000;
const EXTENSION = /\.(png|jpe?g|gif|webp)$/i;
const MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
let namePrefix;
let imageSequence = 0;

export function imageSize(width, height, maxEdge = MAX_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

async function resize(file, type, maxEdge = MAX_EDGE, convert = false) {
  if (!convert && (type === 'image/gif' || file.type === 'image/gif')) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const { width, height } = bitmap;
      if (Math.max(width, height) <= maxEdge) {
        if (!convert) return file;
        const header = new Uint8Array(await file.slice(0, PNG_SIGNATURE.length).arrayBuffer());
        if (PNG_SIGNATURE.every((byte, i) => header[i] === byte)) return file;
      }
      const canvas = h('canvas');
      [canvas.width, canvas.height] = imageSize(width, height, maxEdge);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
      return blob?.type === type ? blob : convert ? null : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return convert ? null : file;
  }
}

export async function asPng(file) {
  const png = await resize(file, 'image/png', Infinity, true);
  return !png || png === file ? png : new File([png], file.name.replace(/\.[^.]+$/, '') + '.png', { type: png.type });
}

export class ImageSend {
  constructor(s) {
    this.s = s;
    this.picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.png,.jpg,.jpeg,.gif,.webp',
      onchange: () => {
        const pick = this.pick;
        this.pick = null;
        const files = [...this.picker.files];
        this.picker.value = '';
        if (pick && !pick.cancelled && pick.target === this.target) this.send(files, false, pick.preparation);
      },
      oncancel: () => {
        this.pick?.preparation?.finish();
        this.pick = null;
      },
    });
    this.batches = new Set();
  }

  bindDrop(compose) {
    const { stage } = this.s;
    const isFileDrop = (e) => {
      const surface = this.target?.imageDropSurface;
      return surface && this.landscape && e.dataTransfer?.types.includes('Files')
        && (surface.contains(e.target) || compose.contains(e.target));
    };
    stage.addEventListener('dragover', (e) => {
      if (!isFileDrop(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.ready ? 'copy' : 'none';
    });
    stage.addEventListener('drop', (e) => {
      if (!isFileDrop(e)) return;
      e.preventDefault();
      this.send([...e.dataTransfer.files]);
    });
  }

  get landscape() { return this.s.osk.orientation() === 'landscape'; }
  get target() { return this.s.content?.keyboardInput; }
  get supported() { return !!this.target?.imagesSupported; }
  get ready() { return !!this.target?.imagesReady; }

  button() {
    return h('button', { class: 'btn on-dark compact kb-action', type: 'button', hidden: !this.supported,
      onclick: () => {
        if (!this.ready) return;
        this.pick?.preparation?.finish();
        const pick = this.pick = { target: this.target };
        openFilePicker(this.picker, () => {
          if (this.pick === pick && !pick.cancelled && pick.target === this.target && this.ready) pick.preparation = this.prepare();
        });
      },
    }, t('terminal.images'));
  }

  fromClipboard(data) {
    if (!this.landscape) return false;
    const files = [...(data?.files ?? [])].filter((file) => Object.hasOwn(MIME, file.type));
    if (!files.length) return false;
    this.send(files, true);
    return true;
  }

  prepare() {
    const transfers = this.s.workspace?.transfers ?? (this.operations ??= new FileTransfers(this.s.stack));
    const controller = new AbortController();
    const finish = (detail, tone) => {
      if (!this.batches.delete(preparation)) return false;
      if (detail) task.finish(detail, tone);
      else task.remove();
      return true;
    };
    const cancel = () => {
      const detail = this.pick?.preparation === preparation ? null : t('files.transfer.cancelled');
      if (finish(detail)) controller.abort();
    };
    const task = transfers.operation(t('terminal.images'), cancel, t('terminal.imagePreparing'));
    const preparation = { task, finish, cancel, signal: controller.signal, target: this.target };
    this.batches.add(preparation);
    return preparation;
  }

  async send(files, clipboard = false, preparation) {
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

    preparation ??= this.prepare();
    const { target, finish, signal } = preparation;
    try {
      const images = [];
      let large = false;
      for (const { file, type, name } of candidates) {
        const image = await resize(file, target.imageFormat ?? type, MAX_EDGE, !!target.imageFormat);
        if (signal.aborted) return;
        if (!image) throw new Error();
        if (image.size > LIMIT) large = true;
        else images.push(new File([image], name, { type: image.type }));
      }
      if (large) this.s.note(t('terminal.imageTooLarge'));
      if (!images.length) { finish(); return; }
      if (this.target !== target || !target.imagesReady) throw new Error();
      await target.sendImages(images, preparation);
    } catch {
      finish(t('terminal.imageUploadFailed'), 'bad');
    }
  }

  cancel(target) {
    for (const job of this.batches) if (!target || job.target === target) job.cancel();
    if (this.pick && (!target || this.pick.target === target)) this.pick.cancelled = true;
  }
}
