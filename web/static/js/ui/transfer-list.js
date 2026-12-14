import { contextActions } from './hold-menu.js';
import { dialog } from './page-dialogs.js';
import { h, keepEvents, svg } from '../core/dom.js';
import { entryIcon, ICONS } from './controls.js';
import { dateText, fmtSize, numberText, t, timeText } from '../core/i18n.js';
import { HAS_TOUCH } from '../core/env.js';
import { chooseDownload, DOWNLOAD_LIMIT } from '../session/download-file.js';
import { safeText } from '../models/file-listing.js';
import { FileTransfers } from '../session/file-transfers.js';
import { Progress, percent } from './progress.js';

const errors = {
  changed: 'changed', limit: 'limit', not_regular: 'notRegular', integrity: 'integrity',
  expired: 'expired', size: 'size', local_io: 'localIo', unconfirmed: 'unconfirmed',
};

export function fileTransferView(stack, options) {
  const transfers = new FileTransfers({ ...options, downloadTarget: (name, imageSize) =>
    chooseDownload(name, globalThis, { shareSize: HAS_TOUCH ? imageSize : undefined }) });
  transfers.presentation = new TransferList(stack, transfers, options.reveal);
  return transfers;
}

// Finished transfers can open or locate the original on the connected computer.
export class TransferList {
  constructor(stack, transfers, reveal) {
    this.reveal = reveal;
    if (stack) {
      this.el = h('div', { class: 'transfer-list' });
      keepEvents(this.el, ['pointerdown', 'pointermove', 'touchstart', 'contextmenu', 'wheel']);
      stack.append(this.el);
    }
    this.transfers = transfers;
    this.expanded = false;
    this.rows = new Map();
  }

  render(jobs, current) {
    if (!this.el) return;
    if (!jobs.length) {
      this.el.replaceChildren();
      this.toggle = null;
      this.rows.clear();
      this.expanded = false;
      return;
    }
    if (!this.toggle) {
      this.toggle = h('button', { type: 'button', class: 'btn compact picker',
        onpointerdown: (event) => event.preventDefault(), onclick: () => {
        this.expanded = !this.expanded;
        this.items.replaceChildren();
        this.rows.clear();
        this.transfers.render();
      } });
      this.items = h('div');
      this.el.append(this.toggle, this.items);
    }
    this.el.classList.toggle('expanded', this.expanded);
    this.toggle.setAttribute('aria-expanded', String(this.expanded));
    this.toggle.replaceChildren(t('files.transfer.list', { n: jobs.length }), svg(ICONS.chevron));
    const operation = jobs.find((job) => job.phase === 'operation');
    const outcome = jobs.findLast((job) => job.phase === 'ended' &&
      (job.operation || job.save || job.request.stream || (job.problem && job.problem !== 'cancelled')));
    const visible = new Set(this.expanded ? jobs : [current || operation || outcome].filter(Boolean));
    for (const [job, row] of this.rows) {
      if (!visible.has(job)) {
        row.remove();
        this.rows.delete(job);
      }
    }
    for (const job of visible) {
      const row = this.rows.get(job) ?? new Progress(this.items);
      row.draw({ thumbnail: job.operation ? null : entryIcon('file', job.request.name), ...this.card(job) });
      if (!this.rows.has(job)) {
        this.rows.set(job, row);
        contextActions(row.el, item => {
          const { actions = [], close } = this.card(job);
          return [...actions.map(action => item(action.text, action.run)), close && item(close.label, close.run)];
        });
      }
    }
  }

  card(job) {
    const { direction } = job.request;
    const name = direction === 'upload' ? safeText(job.request.name) : job.request.name;
    if (job.operation) {
      const { cancel, detail, tone } = job.operation;
      // An operation can outlast the language it started in.
      const text = value => typeof value === 'function' ? value() : value;
      return { label: text(name), detail: text(detail), tone, close: cancel
        ? { label: t('common.cancel'), run: cancel }
        : { label: t('common.close'), run: () => this.transfers.dismiss(job) } };
    }
    const label = t('files.transfer.' + direction, { name });
    const action = (text, run) => ({ text: t(text), run: () => run.call(this.transfers, job) });
    const dismiss = { label: t('common.close'), run: () => this.transfers.dismiss(job) };
    if (job.phase === 'waiting') {
      return { label: name, detail: t('files.transfer.waiting'),
        actions: [action('common.cancel', this.transfers.stop)] };
    }
    if (job.phase === 'ended') {
      if (job.save) {
        const actions = [{ text: t('common.save'), run: job.save }];
        if (job.photos) actions.push({ text: t('files.transfer.saveToPhotos'), run: job.photos });
        return { label: name, detail: t('files.transfer.readyToSave', { size: fmtSize(job.size) }),
          tone: 'ok', wrap: !!job.photos, actions, close: dismiss };
      }
      if (!job.problem) {
        const shown = this.reveal && job.request.path ? [
          { text: t('files.open'), run: () => this.reveal(job.request, true) },
          { text: t('terminal.pathReveal'), run: () => this.reveal(job.request, false) },
        ] : [];
        return { label: name, detail: t('files.transfer.verified', { size: fmtSize(job.size) }), tone: 'ok', actions: shown, close: dismiss };
      }
      const cancelled = job.problem === 'cancelled';
      const key = errors[job.problem] ? 'files.transfer.' + errors[job.problem]
        : job.problem === 'protocol' ? 'files.error.io' : 'files.error.' + job.problem;
      const reason = t(cancelled ? 'files.transfer.cancelled' : key, { limit: DOWNLOAD_LIMIT / 1048576 });
      return { label: t('files.transfer.failure', { name, reason }), tone: cancelled ? null : 'bad',
        actions: job.problem === 'unconfirmed' ? [] : [action('files.transfer.tryAgain', this.transfers.retry)], close: dismiss };
    }
    const close = job.saving || job.phase === 'stopping' || job.problem ? null
      : { label: t('common.cancel'), run: () => this.transfers.stop(job) };
    const detail = job.problem === 'cancelled' ? t('files.transfer.cancelled')
      : job.phase === 'interrupted' ? t('files.transfer.interrupted')
      : job.phase === 'conflict' ? t('files.transfer.decision') : this.detail(job);
    const actions = job.phase === 'conflict' ? [action('files.transfer.choose', this.transfers.askConflict)] : [];
    return { label, detail, pct: percent(job.done, job.size), actions, close };
  }

  detail(job) {
    if (job.size === undefined) return null;
    const bytes = t('files.transfer.bytes', { done: numberText(job.done), total: numberText(job.size) });
    if (!job.rateStart || job.done <= job.rateStart.offset) return bytes;
    const elapsed = performance.now() - job.rateStart.at;
    if (elapsed <= 0) return bytes;
    return t('files.transfer.rate', { bytes, rate: fmtSize((job.done - job.rateStart.offset) * 1000 / elapsed) });
  }

  moved(job) {
    if (job.phase === 'interrupted') return;
    const row = this.rows.get(job);
    row?.setDetail(this.detail(job));
    row?.setPercent(percent(job.done, job.size));
  }

  conflict(job, existing, many, answer) {
    const { file } = job.request;
    const name = safeText(job.request.name);
    const date = (ms) => dateText(ms / 1000) + ' ' + timeText(new Date(ms));
    this.overlay = conflictDialog({
      name,
      details: [
        t('files.transfer.existing', { size: fmtSize(existing.size), time: date(existing.modified * 1000) }),
        t('files.transfer.incoming', { size: fmtSize(file.size), time: date(file.lastModified) }),
        t('files.transfer.replaceText'),
      ],
      choices: ['skip', 'replace'], many, answer,
    });
  }

  closeConflict() {
    this.overlay?.remove();
    this.overlay = null;
  }
}


export function conflictDialog({ name, details, choices, many, answer }) {
  const remember = h('input', { type: 'checkbox' });
  return dialog(t('files.transfer.conflictTitle', { name }), h('div', {},
    details.map((text) => h('p', {}, text)),
    many ? h('label', {}, remember, ' ', t('files.transfer.sameForRest')) : null,
  ), choices.map((choice) => ({
    label: t('files.transfer.' + choice),
    danger: choice === 'replace',
    run: () => answer(choice, remember.checked),
  })));
}
