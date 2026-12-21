// One presentation per signed-in tab. FileTransfers still owns the queues and transfer protocol.
import { h, svg } from '../core/dom.js';
import { tabStore } from '../core/env.js';
import { currentLang, dateTimeText, fmtSize, t } from '../core/i18n.js';
import { DOWNLOAD_LIMIT } from '../session/download-file.js';
import { entryIcon, ICONS } from './controls.js';
import { setText } from './dom-update.js';
import { closeDropdown } from './menu.js';
import { transferDrag } from './transfer-list.js';

const HISTORY = 50;
const button = (label, run, cls = '') => h('button', { type: 'button', class: 'btn compact ' + cls, onclick: run }, label);
const iconButton = (icon, label, run) => h('button', { type: 'button', class: 'btn compact icon',
  'aria-label': label, onclick: run }, svg(icon));

export function transferCenter() {
  const badge = h('span', { class: 'transfer-count', hidden: true });
  const trigger = iconButton(ICONS.transfers, '', attach);
  trigger.className += ' transfer-trigger';
  transferDrag(trigger, document.body);
  trigger.hidden = true;
  trigger.append(badge);
  const panel = h('section', { class: 'transfer-panel', popover: 'auto', role: 'dialog' });
  trigger.popoverTargetElement = panel;
  const list = h('div', { class: 'transfer-rows' });
  const live = new Map();
  let key, language, history = [], filter = '', feedback, timer, frame, showing;
  const opened = () => panel.isConnected && panel.matches(':popover-open');
  function close() {
    if (!opened()) return false;
    panel.hidePopover();
    return true;
  }
  panel.addEventListener('toggle', () => {
    trigger.setAttribute('aria-expanded', String(opened()));
    status();
    if (!opened()) {
      panel.replaceChildren();
      list.replaceChildren();
      for (const item of live.values()) delete item.paint;
    }
  });
  function attach() {
    if (!panel.isConnected) document.body.append(panel);
  }
  function toggle() {
    attach();
    panel.togglePopover();
  }
  panel.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    closeDropdown();
    dismissFeedback();
    draw();
  });

  function persist() {
    if (!key) return;
    tabStore.set(key, JSON.stringify(history.map(({ name, device, direction, destination, time, outcome, size }) =>
      ({ name, device, direction, destination, time, outcome, size }))));
  }

  function forget(...records) {
    history = history.filter(item => !records.includes(item));
    const owners = new Map();
    for (const { owner, job } of records) {
      if (!owner) continue;
      if (!owners.has(owner)) owners.set(owner, []);
      owners.get(owner).push(job);
    }
    for (const [owner, jobs] of owners) owner.dismiss(...jobs);
    persist();
    refresh();
  }

  async function run(record, action) {
    close();
    const { job } = record;
    const outcome = await action.run();
    if (action.retry) forget(record);
    if (action.save && outcome && live.get(job) === record) {
      record.outcome = outcome;
      job.browserDownload = outcome === 'browser';
      job.release?.();
      delete job.save;
      delete job.photos;
      // Bound retained Blob copies without evicting unsaved files or disk handles.
      let remaining = DOWNLOAD_LIMIT;
      for (const item of history) {
        const copy = item.job;
        if (!copy?.release || copy.save || !copy.localFile) continue;
        if (copy.size <= remaining) remaining -= copy.size;
        else {
          delete copy.localFile;
          delete copy.release;
        }
      }
      prune();
    }
  }

  function dismissFeedback() {
    clearTimeout(timer);
    feedback?.remove();
    if (showing) delete showing.paintFeedback;
    feedback = showing = undefined;
  }

  // One surface for the current task and its outcome. Updates leave the buttons
  // in place so a progress tick cannot interrupt a press.
  function notify(record) {
    dismissFeedback();
    if (opened() || record.outcome === 'cancelled') return;
    const { owner, job, outcome } = record;
    const card = owner.card(job);
    const action = card.actions?.find(action => !action.secondary);
    const title = h('span', { class: 'x-name' });
    const detail = h('span', { class: 'x-detail' });
    const pct = h('span', { class: 'x-pct' });
    const progress = h('progress', { max: 100 });
    const summary = button(title, toggle, 'transfer-summary');
    summary.append(detail, progress);
    showing = record;
    feedback = h('div', { class: 'transfer-feedback', role: 'status', 'data-status': outcome, 'data-clipboard': job.request.clipboard },
      summary, !outcome && pct,
      action && button(action.text, () => { dismissFeedback(); run(record, action); }, job.request.clipboard ? 'primary' : ''),
      !outcome && card.close && button(card.close.label, card.close.run, 'transfer-cancel'),
      iconButton(outcome ? ICONS.close : ICONS.chevron, t(outcome ? 'common.close' : 'computer.collapse'), dismissFeedback));
    if (outcome) {
      const message = job.request.images || job.request.clipboard ? card.detail : t('files.transfer.' + outcome) + ' · ' + record.name;
      if (outcome === 'failed' || job.request.clipboard) {
        setText(title, message);
        if (card.detail !== message) setText(detail, card.detail || card.label);
        progress.hidden = true;
      } else setText(summary, message);
      if (outcome !== 'failed') timer = setTimeout(dismissFeedback, job.request.clipboard && !action ? 2500 : 4800);
    } else {
      record.paintFeedback = () => {
        const status = owner.card(job);
        setText(title, record.name);
        setText(detail, status.detail || '');
        pct.hidden = progress.hidden = status.pct == null;
        if (!pct.hidden) {
          setText(pct, status.pct + '%');
          progress.value = status.pct;
        }
      };
      record.paintFeedback();
    }
    feedback.addEventListener('mousedown', event => event.preventDefault());
    document.body.append(feedback);
  }

  function update(owner, jobs, device) {
    if (!key) return;
    let changed = false;
    let notice;
    const present = new Set(jobs);
    for (const [job, record] of live) {
      if (record.owner === owner && !present.has(job)) {
        if (record === showing) dismissFeedback();
        live.delete(job);
        changed = true;
        if (record.time) {
          if (record.outcome === 'pending') record.outcome = 'failed';
          delete record.owner;
          delete record.job;
        }
      }
    }
    for (const job of jobs) {
      let record = live.get(job);
      if (!record) {
        const { direction, destination } = job.request;
        record = { owner, job, direction, destination, device: device.name };
        live.set(job, record);
        if (!notice || notice.phase === 'waiting') notice = record;
      }
      record.name = typeof job.request.name === 'function' ? job.request.name() : job.request.name;
      if (record.phase !== job.phase) {
        if (record === showing || record.phase === 'waiting') notice = record;
        record.phase = job.phase;
        changed = true;
      }
      if (job.phase !== 'ended' || record.time) continue;
      delete record.paint;
      record.time = Date.now();
      record.size = job.size;
      record.outcome = job.problem === 'cancelled' || job.operation?.tone === 'muted' ? 'cancelled'
        : job.problem || job.operation?.tone === 'bad' ? 'failed' : job.save ? 'pending'
        : job.browserDownload ? 'browser' : 'done';
      history.unshift(record);
      notice = record;
    }
    if (!changed) return moved();
    prune();
    if (notice) {
      // Queued files shouldn't hide the currently progressing upload.
      const running = active().find(item => item.phase !== 'waiting');
      if (running && notice.phase === 'waiting') return;
      notify(running && notice.outcome === 'done' ? running : notice);
    }
  }

  function prune() {
    const expired = history.filter(item => item.outcome !== 'pending').slice(HISTORY);
    if (expired.length) return forget(...expired);
    persist();
    refresh();
  }

  function route(record) {
    if (!record.direction) return record.device;
    const here = t('files.transfer.here');
    return record.direction === 'upload' ? here + ' → ' + record.device
      : record.device + ' → ' + (record.destination || here);
  }

  function row(record) {
    const { job, owner, name, time, outcome, size } = record;
    const card = owner?.card(job);
    const detail = h('span', { class: 'transfer-detail' });
    const progress = h('progress', { max: 100 });
    const suffix = name.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
    const filename = h('bdi', { title: name }, h('span', {}, name.slice(0, name.length - suffix.length)), suffix);
    const main = h('div', { class: 'transfer-main' }, filename,
      h('span', { class: 'transfer-route' }, route(record)), progress, detail);
    const el = h('div', { class: 'transfer-row', 'data-status': outcome }, entryIcon(job?.request.images ? 'image' : 'file', name), main);
    const actions = card?.actions ?? [];
    const primary = actions.find(action => !action.secondary);
    if (primary) el.append(button(primary.text, () => run(record, primary), 'transfer-primary'));
    if (!time && card?.close) el.append(iconButton(ICONS.close, card.close.label, card.close.run));
    if (time) {
      const more = h('div', { class: 'transfer-more', hidden: true },
        actions.filter(action => action !== primary).map(action => button(action.text, () => run(record, action))),
        button(t('files.transfer.remove'), () => forget(record)));
      const expand = iconButton(ICONS.more, t('files.transfer.more'), () => {
        more.hidden = !more.hidden;
        expand.setAttribute('aria-expanded', String(!more.hidden));
      });
      el.append(expand, more);
    }
    function paint() {
      const status = time ? card : owner.card(job);
      progress.hidden = status?.pct == null;
      if (!progress.hidden) progress.value = status.pct;
      const description = status?.detail || (status?.tone === 'bad' && status.label)
        || [size != null && fmtSize(size), t('files.transfer.' + outcome), dateTimeText(time)].filter(Boolean).join(' · ');
      setText(detail, (progress.hidden ? '' : status.pct + '% · ') + description);
      detail.title = description;
    }
    paint();
    return { el, paint };
  }

  const active = () => [...live.values()].filter(record => !record.time);
  function draw() {
    const heading = h('header', {}, h('strong', {}, t('files.transfer.title')),
      iconButton(ICONS.close, t('common.close'), close));
    const filters = h('div', { class: 'transfer-filters' });
    for (const [kind, label] of [['', 'files.transfer.all'], ['download', 'files.download'], ['upload', 'files.upload'], ['relay', 'files.transfer.relay']]) {
      const tab = button(t(label), () => { filter = kind; draw(); });
      tab.setAttribute('aria-pressed', String(kind === filter));
      filters.append(tab);
    }
    const matches = record => !filter || filter === record.direction;
    const rows = [...active(), ...history].filter(matches);
    const top = list.scrollTop;
    const children = [];
    let group;
    for (const record of rows) {
      const next = record.time ? 'files.transfer.recent' : 'files.transfer.active';
      if (next !== group) children.push(h('h3', {}, t(next)));
      group = next;
      const view = row(record);
      if (!record.time) record.paint = view.paint;
      children.push(view.el);
    }
    list.replaceChildren(...children);
    if (!rows.length) list.append(h('p', {}, t('files.transfer.empty')));
    const finished = history.filter(record => matches(record) && record.outcome !== 'pending');
    panel.setAttribute('aria-label', t('files.transfer.title'));
    panel.replaceChildren(heading, filters, list);
    if (finished.length) panel.append(button(t('files.transfer.clear'), () => {
      forget(...finished);
    }, 'transfer-clear'));
    list.scrollTop = top;
  }

  function status() {
    const tasks = active();
    const attention = history.some(item => ['failed', 'pending'].includes(item.outcome)) ||
      tasks.some(item => item.job.phase === 'conflict');
    trigger.hidden = !tasks.length && !history.length;
    if (trigger.hidden) return;
    trigger.toggleAttribute('data-attention', attention);
    badge.hidden = tasks.length < 2;
    setText(badge, String(tasks.length));
    const total = tasks.reduce((sum, { job }) => sum + (job.size || 0), 0);
    const done = tasks.reduce((sum, { job }) => sum + (job.done || 0), 0);
    trigger.style.setProperty('--received', total ? Math.min(100, 100 * done / total) + '%' : '0%');
    trigger.toggleAttribute('data-active', !!tasks.length);
    trigger.setAttribute('aria-label', t('files.transfer.list', { n: tasks.length || history.length }));
    trigger.setAttribute('data-tip', t('files.transfer.title'));
  }

  function refresh() {
    status();
    if (opened()) draw();
  }

  function moved() {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      status();
      showing?.paintFeedback?.();
      if (opened()) for (const item of active()) item.paint?.();
    });
  }

  return { trigger, toggle, close, update, moved,
    get historyKey() { return key; },
    relabel(user) {
      const next = user && 'deskway.transfers.' + user;
      if (next === key && language === currentLang()) return;
      language = currentLang();
      if (key !== next) {
        close();
        dismissFeedback();
        live.clear();
        if (key) tabStore.remove(key);
        key = next;
        filter = '';
        history = [];
        if (!key) { trigger.hidden = true; return; }
        try {
          const saved = key && JSON.parse(tabStore.get(key));
          if (Array.isArray(saved)) history = saved.slice(0, HISTORY).filter(item =>
            typeof item?.name === 'string' && Number.isFinite(item.time) && ['done','failed','cancelled','browser','pending'].includes(item.outcome))
            .map(item => item.outcome === 'pending' ? { ...item, outcome: 'failed' } : item);
        } catch { /* A damaged history never blocks the app bar. */ }
      }
      for (const record of active()) {
        const { name } = record.job.request;
        if (typeof name === 'function') record.name = name();
      }
      if (showing) notify(showing);
      refresh();
    },
  };
}
