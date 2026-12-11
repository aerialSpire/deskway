import { fileErrorText } from '../views/file-error.js';
import { byId, h, svg } from '../dom.js';
import { ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { dragDivider } from '../ui/split-divider.js';
import { barBack, pageBar } from '../ui/page-bar.js';
import { computerTag, labelComputerTag } from './picker.js';
import { fileTransferView } from '../views/session/transfer-list.js';
import { FilesView } from '../views/session/files-view.js';
import { Progress } from '../ui/progress.js';
import { TerminalOffers } from '../views/session/terminal-offers.js';

export function terminalFiles({ source, root, isPortrait, computer, width, saveWidth, signal, changed }) {
  const tag = computerTag();
  const close = h('button', { class: 'btn on-dark icon inline', type: 'button', 'aria-label': t('common.close'), onclick: hide }, svg(ICONS.closeThin));
  const content = h('div', { class: 'shell-files-content' });
  const divider = h('div', { class: 'shell-files-divider', 'aria-hidden': 'true' });
  const panel = h('aside', { class: 'shell-files', 'data-surface': 'dark', 'aria-label': t('files.label'), hidden: true },
    divider, content);
  const cardHead = h('header', { class: 'pane-label' },
    h('span', { class: 'sidebar-app-icon', 'aria-hidden': 'true' }, svg(ICONS.folder)),
    h('span', { class: 'pane-identity' }, h('span', { class: 'pane-title' }, t('files.label'))), close);
  const pageHead = pageBar({ leading: barBack(hide, { label: t('common.close'), icon: ICONS.close }), title: t('files.label') });
  layoutChanged();
  byId('pane-area').append(panel);
  const stack = h('div', { class: 'stack shell-notes' });
  root.append(stack);
  const note = new Progress(stack);
  const views = new Map();
  let placed;
  let active, startX, startWidth, openRequest, releaseFiles, paused;
  const fit = (w) => Math.max(240, Math.min(480, root.clientWidth / 2, w ?? 340));
  const setWidth = (w) => panel.style.setProperty('--shell-files-width', fit(w) + 'px');
  setWidth(width());
  window.addEventListener('resize', () => setWidth(width()), { signal });
  dragDivider(divider, {
    start(event) { startX = event.clientX; startWidth = panel.getBoundingClientRect().width; },
    move(event) {
      const next = fit(startWidth + startX - event.clientX);
      setWidth(next);
      return next;
    },
    finish: saveWidth,
  });

  function layoutChanged() {
    const on = isPortrait();
    if (on) delete panel.dataset.surface;
    else panel.dataset.surface = 'dark';
    (on ? cardHead : pageHead).remove();
    const head = on ? pageHead : cardHead;
    if (on) head.append(tag);
    else close.before(tag);
    content.before(head);
  }

  function notify(message) {
    note.draw({ label: message, wrap: true, close: { label: t('common.close'), run: () => note.remove() } });
  }

  function view(link) {
    if (views.has(link)) return views.get(link);
    const connected = () => link.ready;
    let files;
    const transfers = fileTransferView(stack, { connected, update: () => files.update(), uploaded: (path) => files.uploaded(path),
      reopen: () => sync(entry), uploadManager: () => files.manager?.ready ? files.manager : undefined });
    files = new FilesView({ device: link.device, transfers, connected, hasCap: (cap) => link.channel?.caps?.has(cap),
      onControls: () => changed() });
    const entry = { link, files, transfers };
    entry.offers = new TerminalOffers({ blocked: () => !connected(), files: () => files, device: link.device, stack, note: notify,
      here: () => link.device.here, numberFor: (wire) => link.channel.rows?.find(({ id }) => id === wire)?.number,
      openFiles: (path, options) => { const result = files.open(path, options); show(entry); return result; },
      visible: () => active === entry || placed === entry });
    views.set(link, entry);
    sync(entry);
    return entry;
  }

  function sync(entry) {
    if (paused) return;
    const { link, files, transfers } = entry;
    const managerReplaced = !!files.workspace && (files.workspace !== link.channel || !link.channel.allowed);
    if (managerReplaced) {
      entry.offers.clear();
      files.detach({ reconnecting: !link.channel });
    }
    if (managerReplaced || (!link.ready && transfers.channel)) transfers.recover({ managerReplaced });
    files.update();
    if (!link.ready) return;
    files.connect(link.channel);
    if (!transfers.channel) transfers.attach(link.channel.openTransfers());
    link.channel.filesClient = { manager: files.manager, uploads: transfers };
  }

  function show(entry) {
    if (active !== entry) {
      active?.files.show(false);
      releaseFiles?.();
      releaseFiles = source.use(entry.link.device.id);
    }
    active = entry;
    labelComputerTag(tag, computer(entry.link.device.id));
    if (content.firstElementChild !== entry.files.el) content.replaceChildren(entry.files.el);
    panel.hidden = false;
    entry.files.show(true);
    changed();
  }

  function hide() {
    active?.files.show(false);
    releaseFiles?.();
    releaseFiles = active = openRequest = undefined;
    panel.hidden = true;
    changed();
  }

  function remove(entry) {
    if (active === entry) hide();
    if (placed === entry) put(entry, null);
    entry.offers.clear();
    if (entry.link.channel?.filesClient?.uploads === entry.transfers) entry.link.channel.filesClient = undefined;
    entry.transfers.destroy();
    entry.files.destroy();
    views.delete(entry.link);
  }

  // The files tool shows the view of a computer in its own place; the panel beside a terminal gives it up.
  function put(entry, place) {
    if (active === entry) hide();
    placed = place ? entry : undefined;
    if (place) place.prepend(entry.files.el);
    entry.files.show(!!place);
  }

  async function ready(entry) {
    const channel = entry.files.manager?.channel;
    if (channel?.readyState === 'open') return true;
    if (channel?.readyState !== 'connecting') return false;
    return new Promise((resolve) => {
      const waiting = new AbortController();
      const options = { signal: waiting.signal };
      const done = (ok) => { waiting.abort(); resolve(ok); };
      channel.addEventListener('open', () => done(true), options);
      channel.addEventListener('close', () => done(false), options);
      signal.addEventListener('abort', () => done(false), options);
    });
  }

  return {
    notify, hide, get openPanel() { return !panel.hidden; },
    pause() {
      paused = true;
      for (const { link, files, transfers } of views.values()) {
        if (link.channel?.filesClient?.uploads === transfers) link.channel.filesClient = undefined;
        transfers.recover({ managerReplaced: true });
        files.detach({ reconnecting: !link.channel });
      }
    },
    resume() { paused = false; },
    put,
    async showFolder(entry, path) { if (await ready(entry)) await entry.files.open(path); },
    // Beside terminals it is a card in their colours, alone on the page it follows the theme.
    layoutChanged,
    access: (computer) => { const link = source.link(computer); return link && view(link); },
    refresh() {
      for (const entry of views.values()) {
        if (entry.link !== source.link(entry.link.device.id)) remove(entry);
        else sync(entry);
      }
    },
    open(row) {
      const entry = view(source.link(row.computer));
      const request = openRequest = Symbol();
      show(entry);
      void ready(entry).then(async (connected) => {
        if (!connected || active !== entry || openRequest !== request) return;
        try {
          const resolved = await entry.offers.resolveTerminalPath(row.wire, '.');
          if (active === entry && openRequest === request) await entry.files.open(resolved.dir.path);
        } catch (error) { if (active === entry && openRequest === request) entry.files.showNotice(fileErrorText(error)); }
      });
    },
    async fileOffer(link, message) {
      const entry = view(link);
      const { signal } = entry.offers.scope;
      if (await ready(entry) && !signal.aborted) entry.offers.terminalSendOffer(message);
    },
    clipboardOffer(link, number, text) { view(link).offers.terminalClipboard(number, text); },
    async usePath(row, action, path) {
      const entry = view(source.link(row.computer));
      const { signal } = entry.offers.scope;
      if (await ready(entry) && !signal.aborted) await entry.offers.useTerminalPath(action, row.wire, path);
    },
    destroy() { for (const entry of views.values()) remove(entry); },
  };
}
