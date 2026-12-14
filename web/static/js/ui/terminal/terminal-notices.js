import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { noteButton, noteCard } from '../progress.js';
import { TerminalOpening } from './terminal-opening.js';

// What a terminal says when it is returned to: not found, left open elsewhere, or held here or by another browser.
function terminalReturnNotice(t, row) {
  if (!row) return t('terminal.error.return');
  const { number, name, attached, here } = row;
  if (!attached) return t('terminal.returnDetached', { id: number });
  return here ? t('terminal.returnHere', { id: number }) : t('terminal.attached', { name });
}

export class TerminalNotices {
  constructor({ stack, stream, view, opening, choose, retry }) {
    Object.assign(this, { stream, view, stack });
    this.opening = new TerminalOpening({ ...opening, retry, choose });
    this.status = noteCard('passive terminal-status');
    this.earlier = noteCard('terminal-load-earlier', noteButton({ onclick: () => {
      view.options.stage.focus({ preventScroll: true });
      stream.loadEarlier(view.emulator.buffer.active);
    } }, t('terminal.loadEarlier')));
    this.status.hidden = this.earlier.hidden = true;
    stack.append(this.earlier, this.status);
  }

  showWaiting() {
    if (this.refusal && this.stream.refused === undefined) this.showStatus();
    return this.opening.show(this.stream);
  }
  stopWaiting() { this.opening.hide(); }

  updateEarlier() {
    const { view, stream } = this;
    const buffer = view.emulator?.buffer.active;
    this.earlier.hidden = !view.options.shown() || !view.revealed || !stream.running || !stream.channel.truncated
      || buffer?.type !== 'normal' || buffer.viewportY !== 0 || buffer.length >= view.emulator.options.scrollback;
  }

  updateRefusal() {
    if (this.stream.refused === undefined) return;
    const row = this.stream.row;
    const text = terminalReturnNotice(t, row);
    if (this.refusal === text) return;
    this.refusal = text;
    this.showStatus(text);
  }

  showStatus(text) {
    if (!text) this.refusal = undefined;
    this.status.replaceChildren(...(text ? [h('span', { class: 'text' }, text)] : []));
    this.refreshStatus();
  }

  refreshStatus() { this.status.hidden = !this.view.options.shown() || !this.status.textContent; }
}
