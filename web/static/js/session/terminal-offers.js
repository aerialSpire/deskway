import { shownError } from '../dialogs.js';
import { validate } from '../proto.js';
import { h } from '../dom.js';
import { fmtSize, t } from '../i18n.js';
import { Progress } from './progress.js';

// A private OSC 52 write request supplies a base64 UTF-8 value. Ignore reads.
export function terminalClipboardText(data) {
  const match = /^(?:c)?;([A-Za-z0-9+/]*={0,2})$/.exec(data);
  if (!match || match[1].length > 64 * 1024) return null;
  try {
    const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { return null; }
}

export class TerminalOffers {
  constructor(view) {
    this.view = view;
    this.fileOffers = new Set();
    this.clipboardNote = new Progress(view.s.stack, 'clip-note');
  }

  terminalSendOffer(message) {
    if (this.view.workspaceBlocked || validate('control', message)) return;
    const { id, paths } = message;
    if (!paths.length || paths.length > 20) return;
    if (this.fileOffers.size >= 4) {
      const oldest = this.fileOffers.values().next().value;
      oldest.remove();
      this.fileOffers.delete(oldest);
    }
    const card = new Progress(this.view.s.stack, 'terminal-send-note');
    this.fileOffers.add(card);
    const close = () => {
      this.fileOffers.delete(card);
      card.remove();
    };
    const label = t(paths.length === 1 ? 'terminal.sendOfferOne' : 'terminal.sendOffer', { id, n: paths.length });
    const separator = this.view.s.device.os === 'windows' ? /[/\\]/ : '/';
    const names = paths.map((path) => h('span', {}, h('bdi', { title: path }, path.split(separator).at(-1))));
    const detail = h('span', { class: 'terminal-send-files' }, names);
    const draw = (preview) => {
      if (!this.fileOffers.has(card)) return;
      const actions = [{ text: t('common.save'), accent: true, run: () => {
        close();
        void this.saveTerminalFiles(id, paths);
      } }];
      if (preview) actions.push({ text: t('files.preview'), run: () => {
        close();
        void this.useTerminalPath('preview', id, paths[0]);
      } });
      card.draw({ label, detail, wrap: true, actions, close: { label: t('common.close'), run: close } });
    };
    draw(false);
    void this.fillOfferDetails(id, paths, names, card, draw);
  }

  async fillOfferDetails(id, paths, names, card, draw) {
    for (const [index, path] of paths.entries()) {
      if (!this.fileOffers.has(card)) return;
      const item = await this.resolveTerminalPath(id, path).catch(() => null);
      if (!this.fileOffers.has(card)) return;
      if (!item?.row) continue;
      names[index].append(' · ', fmtSize(item.row.entry.size));
      if (paths.length === 1) draw(!!item.row.preview);
    }
  }

  terminalClipboard(id, text) {
    if (this.view.workspaceBlocked) return;
    const close = () => this.clipboardNote.remove();
    const preview = Array.from(text.slice(0, 240)).slice(0, 120).join('');
    const detail = preview + (preview.length < text.length ? '…' : '');
    this.clipboardNote.draw({ label: t('terminal.clipboardOffer', { id }), detail, wrap: true,
      actions: [{ text: t('common.copy'), accent: true, run: async () => {
        try {
          const card = this.clipboardNote.el.firstChild;
          await navigator.clipboard.writeText(text);
          if (this.clipboardNote.el?.firstChild === card) close();
        } catch { this.view.s.note(t('clip.denied')); }
      } }], close: { label: t('common.close'), run: close } });
  }

  resolveTerminalPath(id, text) {
    if (this.view.workspaceBlocked || !this.view.files.manager?.ready) return Promise.reject(shownError('files.disconnected'));
    return this.view.files.manager.request('resolve-terminal-path', { id, text }, 'resolved-terminal-path');
  }

  async useTerminalPath(action, id, text) {
    try {
      const item = await this.resolveTerminalPath(id, text);
      if (this.view.s.closed || this.view.workspaceBlocked) return;
      if (action === 'download') {
        if (!item.row) throw shownError('terminal.regularFileRequired');
        this.view.files.download(item.row.entry, item.dir.path, item.row.stamp);
      } else {
        if (action === 'preview' && !item.row?.preview) throw shownError('files.previewUnavailable');
        this.view.s.showView('files');
        await this.view.files.open(item.dir.path, { reveal: action === 'reveal' ? item.row : undefined });
        if (action === 'preview' && this.view.filesVisible) this.view.files.previewResolved(item);
      }
    } catch (error) {
      this.view.s.note(error.message);
    }
  }

  async saveTerminalFiles(id, paths) {
    let message;
    for (const path of paths) {
      try {
        const item = await this.resolveTerminalPath(id, path);
        if (this.view.s.closed || this.view.workspaceBlocked) return;
        if (!item.row) throw shownError('terminal.regularFileRequired');
        this.view.files.download(item.row.entry, item.dir.path, item.row.stamp, item.row.preview === 'image');
      } catch (error) { message = error.message; }
    }
    if (message) this.view.s.note(message);
  }

  clear() {
    for (const card of this.fileOffers) card.remove();
    this.fileOffers.clear();
    this.clipboardNote.remove();
  }
}
