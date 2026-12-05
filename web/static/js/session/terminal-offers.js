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
    this.clipboardNote = new Progress(view.s.stack);
  }

  files({ id, files }) {
    if (!files.length || files.length > 20) return;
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
    const label = t(files.length === 1 ? 'terminal.sendOfferOne' : 'terminal.sendOffer', { id, n: files.length });
    const detail = h('span', { class: 'terminal-send-files' }, files.map(({ path, name, size }) =>
      h('span', {}, h('bdi', { title: path }, name), ' · ', fmtSize(size))));
    const draw = (preview) => {
      if (!this.fileOffers.has(card)) return;
      const actions = [{ text: t('common.save'), accent: true, run: () => {
        close();
        void this.view.saveTerminalFiles(id, files);
      } }];
      if (preview) actions.push({ text: t('files.preview'), run: () => {
        close();
        void this.view.useTerminalPath('preview', id, files[0].path);
      } });
      card.draw({ label, detail, actions, close: { label: t('common.close'), run: close } });
    };
    draw(false);
    // The lookup returns metadata and the preview type. File bytes are requested by the action.
    if (files.length === 1) {
      void this.view.resolveTerminalPath(id, files[0].path).then((item) => draw(!!item.row?.preview), () => {});
    }
  }

  clipboard(id, text) {
    const close = () => this.clipboardNote.remove();
    const preview = Array.from(text.slice(0, 240)).slice(0, 120).join('');
    const detail = preview + (preview.length < text.length ? '…' : '');
    this.clipboardNote.draw({ label: t('terminal.clipboardOffer', { id }), detail,
      actions: [{ text: t('common.copy'), accent: true, run: async () => {
        try {
          const card = this.clipboardNote.el.firstChild;
          await navigator.clipboard.writeText(text);
          if (this.clipboardNote.el?.firstChild === card) close();
        } catch { this.view.s.note(t('clip.denied')); }
      } }], close: { label: t('common.close'), run: close } });
  }

  clear() {
    for (const card of this.fileOffers) card.remove();
    this.fileOffers.clear();
    this.clipboardNote.remove();
  }
}
