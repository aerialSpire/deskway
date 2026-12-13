import { copyToClipboard } from '../../ui/clipboard.js';
import { fileErrorText } from '../../models/file-error.js';
import { shownError } from '../../ui/dialogs.js';
import { validate } from '../../core/proto.js';
import { copyText, h } from '../../core/dom.js';
import { fmtSize, t } from '../../core/i18n.js';
import { entryReference } from './selection.js';
import { Progress } from '../../ui/progress.js';

const terminalName = (number) => number == null ? t('terminal.label') : t('terminal.numbered', { id: number });

export class TerminalOffers {
  constructor({ blocked, files, openFiles, visible, device, here, stack, note, numberFor }) {
    Object.assign(this, { blocked, files, openFiles, visible, device, here, stack, note, numberFor });
    this.fileOffers = new Set();
    this.scope = new AbortController();
    this.clipboardNote = new Progress(stack, 'clip-note');
  }

  terminalSendOffer(message) {
    if (this.blocked() || validate('control', message)) return;
    const { id: wire, paths } = message;
    if (!paths.length || paths.length > 20) return;
    if (this.fileOffers.size >= 4) {
      const oldest = this.fileOffers.values().next().value;
      oldest.remove();
      this.fileOffers.delete(oldest);
    }
    const card = new Progress(this.stack, 'terminal-send-note');
    this.fileOffers.add(card);
    const close = () => {
      this.fileOffers.delete(card);
      card.remove();
    };
    const label = t(paths.length === 1 ? 'terminal.sendOfferOne' : 'terminal.sendOffer', { terminal: terminalName(this.numberFor(wire)), n: paths.length });
    const separator = this.device.os === 'windows' ? /[/\\]/ : '/';
    const names = paths.map((path) => h('span', {}, h('bdi', { title: path }, path.split(separator).at(-1))));
    const detail = h('span', { class: 'terminal-send-files' }, names);
    const draw = (preview) => {
      if (!this.fileOffers.has(card)) return;
      const actions = [{ text: t('common.save'), accent: true, run: () => {
        if (!this.fileOffers.has(card)) return;
        close();
        void this.saveTerminalFiles(wire, paths);
      } }];
      if (preview) actions.push({ text: t('files.preview'), run: () => {
        if (!this.fileOffers.has(card)) return;
        close();
        void this.useTerminalPath('preview', wire, paths[0]);
      } });
      // Where it is on the computer, in Files over the terminals.
      actions.push({ text: t('terminal.pathReveal'), run: () => {
        if (!this.fileOffers.has(card)) return;
        close();
        void this.useTerminalPath('reveal', wire, paths[0]);
      } });
      card.draw({ label, detail, wrap: true, actions, close: { label: t('common.close'), run: close } });
    };
    draw(false);
    void this.fillOfferDetails(wire, paths, names, card, draw);
  }

  async fillOfferDetails(wire, paths, names, card, draw) {
    for (const [index, path] of paths.entries()) {
      if (!this.fileOffers.has(card)) return;
      const item = await this.resolveTerminalPath(wire, path).catch(() => null);
      if (!this.fileOffers.has(card)) return;
      if (!item?.row) continue;
      names[index].append(' · ', fmtSize(item.row.entry.size));
      if (paths.length === 1) draw(!!item.row.preview);
    }
  }

  async terminalClipboard(number, text) {
    if (this.blocked()) return;
    const { signal } = this.scope;
    const close = () => this.clipboardNote.remove();
    const offer = this.clipboardOffer = Symbol();
    if (this.here()) {
      close();
      if (await copyText(text) || signal.aborted || this.blocked() || this.clipboardOffer !== offer) return;
    }
    const preview = Array.from(text.slice(0, 240)).slice(0, 120).join('');
    const detail = preview + (preview.length < text.length ? '…' : '');
    this.clipboardNote.draw({ label: t('terminal.clipboardOffer', { terminal: terminalName(number) }), detail, wrap: true,
      actions: [{ text: t('common.copy'), accent: true, run: async () => {
        if (signal.aborted || this.blocked()) return;
        const card = this.clipboardNote.el.firstChild;
        if (await copyToClipboard(text, signal) && this.clipboardNote.el?.firstChild === card) close();
      } }], close: { label: t('common.close'), run: close } });
  }

  resolveTerminalPath(wire, text) {
    if (this.blocked() || !this.files().manager?.ready) return Promise.reject(shownError('files.disconnected'));
    return this.files().manager.request('resolve-terminal-path', { id: wire, text }, 'resolved-terminal-path');
  }

  async useTerminalPath(action, wire, text, resolved) {
    const { signal } = this.scope;
    try {
      const item = resolved ?? await this.resolveTerminalPath(wire, text);
      if (signal.aborted || this.blocked()) return;
      if (action === 'download') {
        if (!item.row) throw shownError('terminal.regularFileRequired');
        this.files().download(item.row.entry, item.dir.path, item.row.stamp, { signal });
      } else {
        if (action === 'preview' && !item.row?.preview) throw shownError('files.previewUnavailable');
        await this.openFiles(item.dir.path, { reveal: action === 'reveal' && item.row ? entryReference(item.dir, item.row) : undefined, signal });
        if (!signal.aborted && action === 'preview' && this.visible()) this.files().previewResolved(item);
      }
    } catch (error) {
      if (!signal.aborted) this.note(fileErrorText(error));
    }
  }

  async saveTerminalFiles(wire, paths) {
    const { signal } = this.scope;
    let message;
    for (const path of paths) {
      if (signal.aborted || this.blocked()) return;
      try {
        const item = await this.resolveTerminalPath(wire, path);
        if (signal.aborted || this.blocked()) return;
        if (!item.row) throw shownError('terminal.regularFileRequired');
        this.files().download(item.row.entry, item.dir.path, item.row.stamp, { shareImage: item.row.preview === 'image', signal });
      } catch (error) { message = fileErrorText(error); }
    }
    if (message && !signal.aborted) this.note(message);
  }

  clear() {
    this.scope.abort();
    this.scope = new AbortController();
    for (const card of this.fileOffers) card.remove();
    this.fileOffers.clear();
    this.clipboardNote.remove();
  }
}
