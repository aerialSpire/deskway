import { h } from '../../dom.js';
import { fmtSize, t } from '../../i18n.js';
import { terminalReturnNotice } from './terminal-ui.js';
import { noteButton, noteCard } from '../progress.js';

const OPEN_PHASE = {
  retrying: ['terminal.openRetrying'],
  failed: ['terminal.openFailed'],
  connecting: ['terminal.openConnect', 'terminal.openAwaitChannel'],
  preparing: ['terminal.openPrepare', 'terminal.openAwaitPrepare'],
  opening: ['terminal.openRequest', 'terminal.openAwaitHost'],
  receiving: ['terminal.openReceive', 'terminal.openAwaitHistory'],
  drawing: ['terminal.openDraw', 'terminal.openAwaitRender'],
};

export class TerminalNotices {
  constructor({ stack, stream, view, opening, choose, retry, take, canTake }) {
    Object.assign(this, { stream, view, opening, choose, retry, take, canTake });
    this.status = noteCard('passive terminal-status');
    this.earlier = noteCard('terminal-load-earlier', noteButton({ onclick: () => {
      view.options.stage.focus({ preventScroll: true });
      stream.loadEarlier(view.emulator.buffer.active);
    } }, t('terminal.loadEarlier')));
    this.status.hidden = this.earlier.hidden = true;
    stack.append(this.earlier, this.status);
  }

  showWaiting() {
    const parent = this.opening.parent();
    const phase = parent && this.stream.openingPhase;
    if (!phase) return false;
    const [key, detailKey] = OPEN_PHASE[phase];
    let card = this.card;
    if (card?.phase !== phase || !this.opening.current(card.notice)) {
      clearTimeout(card?.timer);
      const label = h('span');
      const detail = detailKey ? h('small', { hidden: true }, t(detailKey)) : null;
      const bar = phase === 'receiving' ? h('progress', { 'aria-label': t(key) }) : null;
      const actions = phase === 'failed' ? h('div', { class: 'terminal-create' },
        noteButton({ class: 'primary', onclick: this.retry }, t('common.retry')),
        noteButton({ onclick: this.choose }, t('terminal.chooseAnother'))) : null;
      const content = h('div', { class: 'terminal-opening-body' }, label, bar, detail, actions);
      const notice = this.opening.show(content, parent, { busy: phase !== 'failed' });
      const timer = detail && setTimeout(() => { if (this.opening.current(notice)) detail.hidden = false; }, 5000);
      card = this.card = { phase, notice, timer, label, bar, parent };
    } else if (card.parent !== parent) {
      this.opening.place(parent);
      card.parent = parent;
    }
    const id = this.stream.target;
    const label = phase === 'opening' && id != null ? 'terminal.openNumbered'
      : phase === 'failed' && id == null ? 'terminal.error.' + this.stream.failure : key;
    let text = t(label, { id });
    if (card.bar) {
      const { replayTotal, replayLeft } = this.stream.channel;
      const received = replayTotal - replayLeft;
      card.bar.max = replayTotal;
      card.bar.value = received;
      text = t('terminal.openReceiveBytes', { received: fmtSize(received), total: fmtSize(replayTotal) });
    }
    if (card.label.textContent !== text) card.label.textContent = text;
    return true;
  }

  stopWaiting() {
    if (!this.card) return;
    const { notice, timer } = this.card;
    this.card = null;
    clearTimeout(timer);
    this.opening.hide(notice);
  }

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
