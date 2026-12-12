import { h, openFilePicker, svg } from '../../core/dom.js';
import { ICONS } from '../controls.js';
import { t } from '../../core/i18n.js';
import { fileTransferView } from '../transfer-list.js';
import { MAX_EDGE, preparePng, resizeImage } from '../../session/image-preparation.js';
import { carriesFiles } from '../../session/folder-upload.js';

// Pictures pasted, dropped or picked: a desktop puts them on the computer's clipboard; a terminal that `sendsFiles` takes
// any file, uploads it to the computer and types its path, preparing the pictures among them first.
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

  // Named for what the shown target takes: files for a terminal, pictures for a desktop.
  name(button) {
    const label = t(this.target?.sendsFiles ? 'kb.sendFiles' : 'terminal.images');
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  button() {
    return h('button', { class: 'btn on-dark icon compact kb-action', type: 'button', hidden: !this.supported,
      'aria-label': t('terminal.images'), title: t('terminal.images'),
      onclick: () => {
        if (!this.ready) return;
        this.pick?.preparation?.finish();
        const pick = this.pick = { target: this.target };
        this.picker.accept = this.target?.sendsFiles ? '' : '.png,.jpg,.jpeg,.gif,.webp';
        openFilePicker(this.picker, () => {
          if (this.pick === pick && !pick.cancelled && pick.target === this.target && this.ready) pick.preparation = this.prepare();
        });
      },
    }, svg(ICONS.picture));
  }

  fromClipboard(data) {
    if (!this.landscape) return false;
    const files = [...(data?.files ?? [])].filter((file) => Object.hasOwn(MIME, file.type) || this.target?.sendsFiles);
    if (!files.length) return false;
    this.send(files, true);
    return true;
  }

  prepare() {
    const { target } = this;
    const transfers = this.transfers() ?? (this.operations ??= fileTransferView(this.stack, {}));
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
    const files = target?.sendsFiles;
    const task = transfers.operation(t(files ? 'kb.sendFiles' : 'terminal.images'), cancel, t(files ? 'terminal.filesPreparing' : 'terminal.imagePreparing'));
    const preparation = { task, finish, cancel, signal: controller.signal, target };
    this.batches.add(preparation);
    return preparation;
  }

  async send(files, clipboard = false, preparation) {
    if (preparation && !this.batches.has(preparation)) return;
    const candidates = [];
    const anyFile = !!this.target?.sendsFiles;
    let other = false;
    for (const file of files) {
      const ext = (clipboard ? MIME[file.type] : EXTENSION.exec(file.name)?.[1])?.toLowerCase();
      if (ext) candidates.push({ file, ext });
      else if (anyFile) candidates.push({ file });
      else other = true;
    }
    if (other) this.note(t('kb.imageFormats'));
    if (!candidates.length || !this.ready) {
      if (candidates.length) this.note(t('files.disconnected'));
      preparation?.finish();
      return;
    }

    preparation ??= this.prepare();
    const { target, finish, signal } = preparation;
    try {
      const images = [];
      let large = false;
      for (const { file, ext } of candidates) {
        // Any other file goes as it is.
        if (!ext) {
          images.push({ file });
          continue;
        }
        const type = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        const blob = target.imageFormat === 'image/png' ? await preparePng(file, MAX_EDGE) : await resizeImage(file, type);
        if (signal.aborted) return;
        if (!blob) throw new Error();
        if (blob.size > LIMIT) large = true;
        else images.push({ blob, ext });
      }
      if (large) this.note(t('terminal.imageTooLarge'));
      if (!images.length) { finish(); return; }
      if (this.target !== target || !target.imagesReady) throw new Error();
      await target.sendImages(images, preparation);
    } catch {
      finish(t(target.sendsFiles ? 'terminal.filesUploadFailed' : 'terminal.imageUploadFailed'), 'bad');
    }
  }

  cancel(target) {
    for (const job of this.batches) if (!target || job.target === target) job.cancel();
    if (this.pick && (!target || this.pick.target === target)) this.pick.cancelled = true;
  }
}
