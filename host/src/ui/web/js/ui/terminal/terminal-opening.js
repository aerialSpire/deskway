import { h } from '../../dom.js';
import { fmtSize, t } from '../../i18n.js';
import { spinner } from '../controls.js';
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

const paneNotice = {
  show(content, parent, { busy, notice = noteCard('terminal-opening') }) {
    notice.replaceChildren(...(busy ? [spinner(), content] : [content]));
    if (notice.parentElement !== parent) parent.append(notice);
    return notice;
  },
  current: (notice) => !!notice.parentElement,
  place: (parent, notice) => parent.append(notice),
  hide: (notice) => notice.remove(),
};

export class TerminalOpening {
  constructor({ parent, retry, choose, ...surface }) {
    Object.assign(this, { parent, retry, choose, surface: { ...paneNotice, ...surface } });
  }

  show(stream) {
    const parent = this.parent();
    const phase = parent && stream.openingPhase;
    if (!phase) return false;
    const [key, detailKey] = OPEN_PHASE[phase];
    const { surface } = this;
    let card = this.card;
    const current = card && surface.current(card.notice) ? card.notice : undefined;
    if (card?.phase !== phase || !current) {
      clearTimeout(card?.timer);
      const label = h('span');
      const detail = detailKey ? h('small', { hidden: true, 'data-i18n': detailKey }, t(detailKey)) : null;
      const bar = phase === 'receiving' ? h('progress', { 'aria-label': t(key) }) : null;
      const actions = phase === 'failed' ? h('div', { class: 'terminal-create' },
        noteButton({ class: 'primary', onclick: this.retry }, t('common.retry')),
        noteButton({ onclick: this.choose }, t('terminal.chooseAnother'))) : null;
      const content = h('div', { class: 'terminal-opening-body' }, label, bar, detail, actions);
      const notice = surface.show(content, parent, { busy: phase !== 'failed', notice: current });
      const timer = detail && setTimeout(() => { if (surface.current(notice)) detail.hidden = false; }, 5000);
      card = this.card = { phase, notice, timer, label, bar, parent };
    } else if (card.parent !== parent) {
      surface.place(parent, card.notice);
      card.parent = parent;
    }
    const number = stream.number;
    const label = phase === 'opening' && number != null ? 'terminal.openNumbered'
      : phase === 'failed' && number == null ? 'terminal.error.' + (stream.failure ?? 'open') : key;
    let text = t(label, { id: number });
    if (card.bar) {
      const { replayTotal, replayLeft } = stream.channel;
      const received = replayTotal - replayLeft;
      card.bar.max = replayTotal;
      card.bar.value = received;
      text = t('terminal.openReceiveBytes', { received: fmtSize(received), total: fmtSize(replayTotal) });
    }
    if (card.label.textContent !== text) card.label.textContent = text;
    return true;
  }

  hide() {
    if (!this.card) return;
    const { notice, timer } = this.card;
    this.card = null;
    clearTimeout(timer);
    this.surface.hide(notice);
  }
}
