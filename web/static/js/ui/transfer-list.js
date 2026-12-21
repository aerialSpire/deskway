import { contextActions } from './hold-menu.js';
import { dialog } from './page-dialogs.js';
import { h, keepEvents, svg } from '../core/dom.js';
import { entryIcon, ICONS } from './controls.js';
import { dateText, fmtSize, numberText, t, timeText } from '../core/i18n.js';
import { toast } from './toast.js';
import { chooseDownload, DOWNLOAD_LIMIT } from '../session/download-file.js';
import { safeText } from '../models/file-listing.js';
import { FileTransfers } from '../session/file-transfers.js';
import { Progress, percent } from './progress.js';
import { draggable } from './floating.js';

// A portrait transfer control moves together with its notice.
export function transferDrag(button, container) {
  let origin, dragged;
  draggable(button, {
    slop: 5,
    ignore: e => !e.isPrimary || e.button !== 0 || button.parentElement !== container ||
      document.documentElement.dataset.layout !== 'portrait',
    start() {
      dragged = false;
      origin = button.getBoundingClientRect();
    },
    move(dx, dy) {
      dragged = true;
      container.style.setProperty('--transfer-x', origin.left + dx + 'px');
      container.style.setProperty('--transfer-y', origin.top + dy + 'px');
      container.toggleAttribute('data-transfer-below', origin.top + dy < innerHeight / 2);
    },
  });
  button.addEventListener('click', event => {
    if (dragged && event.detail) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    dragged = false;
  }, true);
}

const errors = {
  changed: 'changed', limit: 'limit', not_regular: 'notRegular', integrity: 'integrity',
  expired: 'expired', size: 'size', local_io: 'localIo', unconfirmed: 'unconfirmed',
};

export function fileTransferView(stack, options) {
  const transfers = new FileTransfers({ ...options, downloadTarget: (name, imageSize) =>
    chooseDownload(name, globalThis, { shareSize: imageSize }) });
  transfers.presentation = new TransferList(stack, transfers, options.reveal, options);
  return transfers;
}

// A downloaded copy is never opened via its source path. Only inert document/media types
// can be displayed in the browser. In particular HTML and SVG are never navigated to.
const formats = new Map(Object.entries({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', md: 'text/plain', csv: 'text/plain',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
}));

function localActions(job) {
  if (!job.localFile) return [];
  const name = job.request.name;
  const type = formats.get(name.split('.').at(-1).toLowerCase());
  const actions = [];
  async function read() {
    const blob = await job.localFile();
    if (blob.size !== job.size) throw new Error('changed');
    return blob;
  }
  if (type) actions.push({ text: t('files.open'), run: async () => {
    const viewer = window.open('about:blank', '_blank');
    if (!viewer) return toast(t('windows.blocked'));
    viewer.opener = null;
    try {
      const blob = await read();
      const url = URL.createObjectURL(blob.slice(0, blob.size, type));
      viewer.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      viewer.close();
      toast(t('files.transfer.unavailable'));
    }
  } });
  if (!job.photos && typeof File !== 'undefined' && globalThis.navigator?.share && navigator.canShare?.({ files: [new File([], name, { type })] })) {
    actions.push({ text: t('files.transfer.share'), run: async () => {
      try {
        const files = [new File([await read()], name, { type })];
        if (!navigator.canShare({ files })) throw new Error('unsupported');
        await navigator.share({ files });
      } catch (error) {
        if (error.name !== 'AbortError') toast(t('files.transfer.unavailable'));
      }
    } });
  }
  return actions;
}
export class TransferList {
  constructor(stack, transfers, reveal, { center, device, retain } = {}) {
    Object.assign(this, { center, device, retain });
    this.reveal = reveal;
    if (stack && !center) {
      this.el = h('div', { class: 'transfer-list' });
      keepEvents(this.el, ['pointerdown', 'pointermove', 'touchstart', 'contextmenu', 'wheel']);
      stack.append(this.el);
    }
    this.transfers = transfers;
    this.expanded = false;
    this.rows = new Map();
  }

  dismiss(...jobs) { this.transfers.dismiss(...jobs); }

  render(jobs, current) {
    if (this.center) {
      this.retain(this.transfers.unfinished);
      this.center.update(this, jobs.filter(job => !job.request.relay && !job.request.batch?.grouped), this.device());
      return;
    }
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
      transferDrag(this.toggle, this.el);
      this.items = h('div');
      this.el.append(this.toggle, this.items);
    }
    this.el.classList.toggle('expanded', this.expanded);
    this.toggle.setAttribute('aria-expanded', String(this.expanded));
    const label = t('files.transfer.list', { n: jobs.length });
    this.toggle.setAttribute('aria-label', label);
    this.toggle.replaceChildren(svg(ICONS.transfers), h('span', {}, label), svg(ICONS.chevron));
    const operation = jobs.find((job) => job.phase === 'operation');
    const outcome = jobs.findLast((job) => job.phase === 'ended' &&
      (job.operation || job.save || (job.problem && job.problem !== 'cancelled')));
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
    const name = direction === 'upload' && !job.operation ? safeText(job.request.name) : job.request.name;
    if (job.operation && !(direction === 'download' && job.operation.tone === 'ok')) {
      const { cancel, detail, tone } = job.operation;
      const pct = cancel && job.size != null ? percent(job.done, job.size) : null;
      const retry = job.retryImages?.run;
      // An operation can outlast the language it started in.
      const text = value => typeof value === 'function' ? value() : value;
      return { label: text(name), detail: text(detail), tone, pct,
        actions: retry ? [{ text: t('common.retry'), retry: true, run: retry }] : [], close: cancel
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
        const actions = [{ text: t('common.save'), run: job.save, save: true }];
        if (job.photos) actions.push({ text: t('files.transfer.saveToPhotos'), run: job.photos, save: true });
        if (this.center) actions.push(...localActions(job));
        return { label: name, detail: t('files.transfer.readyToSave', { size: fmtSize(job.size) }),
          tone: 'ok', wrap: !!job.photos, actions, close: dismiss };
      }
      if (!job.problem) {
        const download = direction === 'download';
        const actions = download ? localActions(job) : [];
        if (this.reveal && job.request.path) {
          if (!download) actions.push({ text: t('files.open'), run: () => this.reveal(job.request, true) });
          actions.push({ text: t(download ? 'files.transfer.original' : 'terminal.pathReveal'), run: () => this.reveal(job.request, false), secondary: true });
        }
        const detail = job.browserDownload ? t('files.transfer.browser') : job.operation
          ? fmtSize(job.size) : t('files.transfer.verified', { size: fmtSize(job.size) });
        return { label: name, detail, tone: 'ok', actions, close: dismiss };
      }
      const cancelled = job.problem === 'cancelled';
      const key = errors[job.problem] ? 'files.transfer.' + errors[job.problem]
        : job.problem === 'protocol' ? 'files.error.io' : 'files.error.' + job.problem;
      const reason = t(cancelled ? 'files.transfer.cancelled' : key, { limit: DOWNLOAD_LIMIT / 1048576 });
      return { label: t('files.transfer.failure', { name, reason }), tone: cancelled ? null : 'bad',
        actions: job.problem === 'unconfirmed' ? [] : [{ ...action('files.transfer.tryAgain', this.transfers.retry), retry: true }], close: dismiss };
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
    const bytes = this.center ? fmtSize(job.done) + ' / ' + fmtSize(job.size)
      : t('files.transfer.bytes', { done: numberText(job.done), total: numberText(job.size) });
    if (!job.rateStart || job.done <= job.rateStart.offset) return bytes;
    const elapsed = performance.now() - job.rateStart.at;
    if (elapsed <= 0) return bytes;
    return t('files.transfer.rate', { bytes, rate: fmtSize((job.done - job.rateStart.offset) * 1000 / elapsed) });
  }

  moved(job) {
    if (job.phase === 'interrupted') return;
    if (this.center) return this.center.moved();
    const row = this.rows.get(job);
    row?.setDetail(job.operation?.detail ?? this.detail(job));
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
