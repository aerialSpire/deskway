import { fileErrorText } from '../../models/file-error.js';
import { h } from '../../core/dom.js';
import { fmtSize, t } from '../../core/i18n.js';
import { displayName } from '../../models/file-listing.js';
import { virtualFile } from '../../session/virtual-file.js';
import { waitingCard } from '../../ui/waiting.js';

const button = (key, run) => h('button', { class: 'btn compact', type: 'button', onclick: run }, t(key));

export class FilePreview {
  constructor(view) {
    this.view = view;
    this.el = h('section', { class: 'preview-pane', hidden: true, 'aria-label': t('files.preview') });
    this.cache = new Map();
    this.thumbnailQueue = new Map();
    this.loading = 0;
    this.observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) {
          this.observer.unobserve(target);
          this.thumbnailQueue.set(target, target.fileRow);
        }
      }
      void this.thumbnails();
    }, { root: view.list, rootMargin: '72px' });
  }

  marker(row) {
    if (!this.view.content?.ready || !row) return null;
    if (row.preview === 'video') return h('span', { class: 'thumb-sq vid', 'aria-hidden': 'true' }, '▶');
    if (row.preview !== 'image' || row.entry.size > 4 * 1024 * 1024) return null;
    const target = h('span', { class: 'thumb-sq', 'aria-hidden': 'true' });
    target.fileRow = row;
    this.observer.observe(target);
    return target;
  }

  async thumbnails() {
    while (!this.current && this.loading < 2 && this.thumbnailQueue.size) {
      const [target, row] = this.thumbnailQueue.entries().next().value;
      this.thumbnailQueue.delete(target);
      if (!target.isConnected) continue;
      this.loading++;
      void this.thumbnail(target, row).finally(() => {
        this.loading--;
        void this.thumbnails();
      });
    }
  }

  async thumbnail(target, row) {
    const manager = this.view.manager;
    let info;
    try {
      const key = `${row.stamp}:${row.entry.size}:${row.entry.modified}`;
      let image = this.cache.get(key);
      if (!image) {
        info = await manager.request('content_open', { entry: row.ref, purpose: 'thumbnail' }, 'content');
        const data = await this.view.content.bytes(info.handle, info.size);
        const bitmap = await createImageBitmap(new Blob([data], { type: info.mime }));
        try {
          if (bitmap.width * bitmap.height > 24_000_000) return;
          const canvas = h('canvas', { width: 64, height: 64 });
          const size = Math.min(bitmap.width, bitmap.height);
          canvas.getContext('2d').drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, 64, 64);
          image = canvas.toDataURL();
        } finally { bitmap.close(); }
        if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(key, image);
      }
      if (target.isConnected) target.replaceChildren(h('img', { src: image, alt: '' }));
    } catch { /* Leave the file marker if the browser cannot decode this format. */ }
    finally {
      if (info) void manager.request('content_close', { handle: info.handle }).catch(() => {});
    }
  }

  async show(row, position = '') {
    this.close(false);
    const view = this.view;
    const manager = view.manager;
    const info = { revoke: [] };
    this.current = info;
    const ref = row.ref;
    const name = displayName(row.entry.name);
    const body = h('div', { class: 'preview-body' }, waitingCard());
    const download = button('files.download', () => view.download(row.entry, ref.dir.path, ref.stamp));
    const open = button('files.openDefault', () => view.openDefault(ref));
    open.hidden = !view.openable(row);
    const step = async (direction) => {
      try {
        const next = await manager.request('neighbor', { entry: ref, sort: view.sort, hidden: view.hidden, direction }, 'neighbor_result');
        if (this.current !== info || !next.row) return;
        next.row.ref = { dir: ref.dir, entry: next.row.entry.name, stamp: next.row.stamp };
        await this.show(next.row, `${next.index} / ${next.total}`);
      } catch (error) { if (this.current === info) body.textContent = fileErrorText(error); }
    };
    this.el.replaceChildren(
      h('header', { class: 'preview-top' }, h('bdi', { class: 'name' }, name), fmtSize(row.entry.size),
        download, open, button('common.close', () => this.close())),
      body,
      h('nav', { class: 'preview-nav' }, button('files.previous', () => step('previous')), position, button('files.next', () => step('next'))),
    );
    this.el.hidden = false;
    try {
      const content = await view.openContent();
      if (this.current !== info) return;
      const file = await manager.request('content_open', { entry: ref, purpose: 'preview' }, 'content');
      info.handle = file.handle;
      info.manager = manager;
      if (this.current !== info) { this.release(info); return; }
      const range = (offset, length) => content.range(file.handle, offset, length);
      if (file.preview === 'pdf') {
        if (navigator.pdfViewerEnabled === false) throw new Error();
        body.replaceChildren(button('files.viewPdf', async () => {
          const viewer = window.open('about:blank', '_blank');
          if (!viewer) { body.textContent = t('files.previewUnavailable'); return; }
          viewer.opener = null;
          try {
            const token = await virtualFile({ size: file.size, mime: file.mime, once: true }, range);
            if (this.current !== info || viewer.closed) { token.revoke(); viewer.close(); return; }
            info.revoke.push(token.revoke);
            viewer.location.replace(token.url);
          } catch {
            viewer.close();
            if (this.current === info) body.textContent = t('files.previewUnavailable');
          }
        }));
        return;
      }
      if (file.preview === 'video' || file.preview === 'audio') {
        const token = await virtualFile({ size: file.size, mime: file.mime }, range);
        if (this.current !== info) { token.revoke(); return; }
        info.revoke.push(token.revoke);
        body.replaceChildren(h(file.preview, {
          controls: true, preload: 'metadata', src: token.url,
          onerror: () => { if (this.current === info) body.textContent = t('files.previewUnavailable'); },
        }));
        return;
      }
      const data = await content.bytes(file.handle, file.size);
      if (this.current !== info) return;
      if (file.preview === 'text') {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
        body.replaceChildren(h('pre', {}, text));
      } else {
        const image = await createImageBitmap(new Blob([data], { type: file.mime }));
        try {
          if (image.width * image.height > 48_000_000) throw new Error();
          if (this.current !== info) return;
          const canvas = h('canvas', { class: 'preview-img', role: 'img', 'aria-label': name,
            width: image.width, height: image.height });
          canvas.getContext('2d').drawImage(image, 0, 0);
          body.replaceChildren(canvas);
        } finally { image.close(); }
      }
    } catch (error) {
      if (this.current === info) body.textContent = fileErrorText(error, t('files.previewUnavailable'));
    }
  }

  release(info) {
    for (const revoke of info.revoke.splice(0)) revoke();
    if (info.handle) {
      void info.manager.request('content_close', { handle: info.handle }).catch(() => {});
      info.handle = null;
    }
  }

  close(resumeThumbnails = true) {
    const info = this.current;
    this.current = null;
    this.el.hidden = true;
    this.el.replaceChildren();
    if (info) this.release(info);
    if (resumeThumbnails) void this.thumbnails();
  }

  resetThumbnails() {
    this.observer.disconnect();
    this.thumbnailQueue.clear();
  }

  reset() {
    this.resetThumbnails();
    this.close();
  }
}
