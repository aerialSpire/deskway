import { h, openFilePicker, svg } from '../../core/dom.js';
import { ICONS } from '../controls.js';
import { t } from '../../core/i18n.js';
import { fileTransferView } from '../transfer-list.js';
import { resizeImage } from '../../session/image-preparation.js';
import { carriesFiles } from '../../session/folder-upload.js';

// Desktop transfers the original selection through the panel's file sender. Terminal prepares images and types their uploaded paths.
const LIMIT = 20 * 1024 * 1024;
const EXTENSION = /\.(png|jpe?g|gif|webp)$/i;
const MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

export class ImageSend {
  constructor({ stage, stack, target, transfers, note, orientation }) {
    Object.assign(this, { stage, stack, targetFor: target, transfers, note, orientation });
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
    const { stage } = this;
    const isFileDrop = (e) => {
      const surface = this.target?.imageDropSurface;
      return this.landscape && carriesFiles(e)
        && (compose.contains(e.target) || surface?.contains(e.target));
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

  get landscape() { return this.orientation() === 'landscape'; }
  get target() { return this.targetFor(); }
  get supported() { return !!this.target?.imagesSupported; }
  get ready() { return !!this.target?.imagesReady; }

  button() {
    return h('button', { class: 'btn on-dark icon compact kb-action', type: 'button', hidden: !this.supported,
      'aria-label': t('terminal.images'), title: t('terminal.images'),
      onclick: () => {
        if (!this.ready) return;
        this.pick?.preparation?.finish();
        const pick = this.pick = { target: this.target };
        openFilePicker(this.picker, () => {
          if (pick.target.sendImageFiles) return;
          if (this.pick === pick && !pick.cancelled && pick.target === this.target && this.ready) pick.preparation = this.prepare();
        });
      },
    }, svg(ICONS.picture));
  }

  fromClipboard(data) {
    if (!this.landscape) return false;
    const files = [...(data?.files ?? [])].filter((file) => Object.hasOwn(MIME, file.type));
    if (!files.length) return false;
    this.send(files, true);
    return true;
  }

  prepare() {
    const { target } = this;
    if (this.failed) this.failed.run = null;
    const transfers = this.transfers() ?? (this.operations ??= fileTransferView(this.stack, {}));
    const controller = new AbortController();
    const finish = (detail, tone) => {
      if (!this.batches.delete(preparation)) return false;
      if (tone === 'bad' && preparation.retry && this.target === target) {
        // Only the last failed batch in the current terminal can be sent again.
        const retryImages = this.failed = { run: preparation.retry };
        task.finish(detail, tone, { retryImages, release: () => { retryImages.run = null; } });
      } else if (detail) task.finish(detail, tone);
      else task.remove();
      return true;
    };
    const cancel = () => {
      const detail = this.pick?.preparation === preparation ? null : t('files.transfer.cancelled');
      if (finish(detail, 'muted')) controller.abort();
    };
    const task = transfers.operation(t('terminal.images'), cancel, t('terminal.imagePreparing'), { direction: 'upload', images: true });
    const preparation = { task, finish, cancel, signal: controller.signal, target };
    this.batches.add(preparation);
    return preparation;
  }

  async send(files, clipboard = false, preparation) {
    if (preparation && !this.batches.has(preparation)) return;
    const candidates = [];
    let other = false;
    for (const file of files) {
      const ext = (clipboard ? MIME[file.type] : EXTENSION.exec(file.name)?.[1])?.toLowerCase();
      if (ext) candidates.push({ file, ext });
      else other = true;
    }
    if (other) this.note(t('kb.imageFormats'));
    if (candidates.length && !this.ready && this.target?.waitForUpload) {
      preparation ??= this.prepare();
      await preparation.target.waitForUpload();
      if (preparation.signal.aborted || this.target !== preparation.target) return;
    }
    if (!candidates.length || !this.ready) {
      if (candidates.length) this.note(t('files.disconnected'));
      preparation?.finish();
      return;
    }

    if (this.target.sendImageFiles) return this.target.sendImageFiles(candidates.map(({ file }) => file));
    preparation ??= this.prepare();
    const { target, finish, signal } = preparation;
    try {
      const images = [];
      let large = false;
      for (const { file, ext } of candidates) {
        const type = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        const blob = await resizeImage(file, type);
        if (signal.aborted) return;
        if (!blob) throw new Error();
        if (blob.size > LIMIT) large = true;
        else images.push({ blob, ext });
      }
      if (large) this.note(t('terminal.imageTooLarge'));
      if (!images.length) { finish(); return; }
      if (this.target !== target || !target.imagesReady) throw new Error();
      preparation.retry = () => {
        if (this.failed?.run !== preparation.retry || this.target !== target || !target.imagesReady) {
          this.note(t('files.disconnected'));
          return;
        }
        return this.send(images.map(image => image.blob), true);
      };
      await target.sendImages(images, preparation);
    } catch {
      finish(t('terminal.imageUploadFailed'), 'bad');
    }
  }

  cancel(target) {
    if (this.failed && (!target || target === this.target)) this.failed.run = null;
    for (const job of this.batches) if (!target || job.target === target) job.cancel();
    if (this.pick && (!target || this.pick.target === target)) this.pick.cancelled = true;
  }
}
