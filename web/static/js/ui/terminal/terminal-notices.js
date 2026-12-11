import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import { terminalReturnNotice } from './terminal-ui.js';
import { noteButton, noteCard } from '../progress.js';
import { TerminalOpening } from './terminal-opening.js';

export class TerminalNotices {
  constructor({ stack, stream, view, opening, choose, retry, take, canTake }) {
    Object.assign(this, { stream, view, take, canTake });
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
    // Taking it over answers the notice that offered it.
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
    const revision = this.canTake?.() ? row?.holder_rev : undefined;
    const text = terminalReturnNotice(t, row);
    if (this.refusal?.text === text && this.refusal?.revision === revision) return;
    this.refusal = { text, revision };
    this.showStatus(text, Number.isSafeInteger(revision)
      && noteButton({ onclick: () => this.take(revision) }, t('terminal.takeOver')));
  }

  showStatus(text, action) {
    if (!text) this.refusal = undefined;
    this.status.replaceChildren(...(text ? [h('span', { class: 'text' }, text)] : []), ...(action ? [action] : []));
    this.status.classList.toggle('passive', !action);
    this.refreshStatus();
  }

  refreshStatus() { this.status.hidden = !this.view.options.shown() || !this.status.textContent; }
}
