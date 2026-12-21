// A computer's Files view for the terminals: opened from a terminal it shows in the layer over the workspace, and the
// Files tool docks the same view in its own place. One view per computer's link, with its transfers and the offers a
// terminal makes (a path to show, a file a program sends).
import { fileErrorText } from '../../models/file-error.js';
import { h } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { fileTransferView } from '../../ui/transfer-list.js';
import { FilesView } from './files-view.js';
import { displayName, encodeName, pathText } from '../../models/file-listing.js';
import { toast } from '../../ui/toast.js';
import { TerminalOffers } from './terminal-offers.js';

// `terminals`: { openIn(computer, path) } for the Files menus.
export function terminalFiles({ source, root, layer, center, foreground, go, computer, showDesktop, terminals, signal, changed }) {
  const stack = h('div', { class: 'stack shell-notes' });
  root.append(stack);
  const views = new Map();
  const folders = new Set();
  const overviews = new Map();
  let placed;
  let active, openRequest, releaseFiles, paused;

  function view(link) {
    if (views.has(link)) return views.get(link);
    const connected = () => link.ready;
    // The view speaks as it is made, before its entry is complete.
    let files, entry, release;
    const transfers = fileTransferView(stack, { connected, center, device: () => link.device,
      retain: active => {
        if (active) release ??= source.use(link.device.id);
        else { release?.(); release = undefined; }
      },
      update: () => files.update(), uploaded: (path) => files.uploaded(path),
      reveal: ({ path, name, entry: key }, activate) => {
        foreground();
        show(entry);
        void files.open(path, { reveal: { entry: key ?? encodeName(name) }, activate });
      },
      reopen: () => sync(entry), uploadManager: () => files.manager?.ready ? files.manager : undefined });
    const options = { device: link.device, transfers, connected, hasCap: (cap) => link.channel?.caps?.has(cap),
      showDesktop: () => showDesktop(link.device.id),
      terminals: { openedOn: terminals.openedOn, openIn: (path) => terminals.openIn(link.device.id, path) },
    };
    files = new FilesView({ ...options, onControls: () => changed(), onPath: () => { if (entry && active === entry) layer.describe(where(entry)); } });
    entry = { link, files, transfers, options };
    entry.offers = new TerminalOffers({ blocked: () => !connected(), files: () => files, device: link.device, stack, note: toast,
      numberFor: (wire) => link.channel.rows?.find(({ id }) => id === wire)?.number,
      openFiles: (path, options) => { const result = files.open(path, options); show(entry); return result; },
      visible: () => active === entry || placed === entry });
    views.set(link, entry);
    sync(entry);
    return entry;
  }

  // A docked folder keeps its own listing and history across tab switches.
  function directory(onPath, selection) {
    let entry;
    function destroy() {
      if (!entry) return;
      folders.delete(entry);
      entry.files.destroy();
      entry = undefined;
    }
    return {
      destroy,
      access(id) {
        const link = source.link(id);
        if (entry && entry.link !== link) destroy();
        if (!link || entry) return entry;
        const { files: owner, options } = view(link);
        entry = { link, files: new FilesView({ ...options, onPath: () => onPath(entry?.files.path) }) };
        entry.files.dockedSelection = selection;
        selection = undefined;
        folders.add(entry);
        entry.files.share(owner);
        return entry;
      },
      put({ files }, slot) {
        if (slot) slot.prepend(files.el);
        files.show(!!slot);
      },
    };
  }

  function sync(entry) {
    const { link, files, transfers } = entry;
    if (paused && !transfers.unfinished) return;
    files.device = link.device;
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

  // The folder's name, and the computer and path it is in.
  function where({ link, files }) {
    const path = files.path ?? [], name = computer(link.device.id)?.name ?? link.device.name;
    return { name: path.length ? displayName(path.at(-1)) : name, place: path.length ? `${name} · ${pathText(path, link.device.os)}` : '' };
  }

  function show(entry) {
    if (active !== entry) {
      releaseFiles?.();
      releaseFiles = source.use(entry.link.device.id);
    }
    if (layer.view?.content !== entry.files.el) {
      const id = entry.link.device.id;
      layer.open({ kind: 'files', icon: ICONS.folder, computer: id, content: entry.files.el, escapes: true, ...where(entry),
        goTo: () => go({ type: 'open', tool: 'files', computer: id, at: entry.files.path,
          selection: entry.files.entries?.snapshot() }), closed: () => left(entry) });
    }
    active = entry;
    entry.files.show(true);
    changed();
  }

  // The layer closed, or showed something else.
  function left(entry) {
    if (active !== entry) return;
    entry.files.preview.close(false);
    entry.files.show(false);
    releaseFiles?.();
    releaseFiles = active = openRequest = undefined;
    changed();
  }

  function hide() { if (active) layer.close(); }

  function remove(entry) {
    if (active === entry) hide();
    if (placed === entry) put(entry, null);
    entry.offers.clear();
    if (entry.link.channel?.filesClient?.uploads === entry.transfers) entry.link.channel.filesClient = undefined;
    entry.transfers.destroy();
    entry.files.destroy();
    views.delete(entry.link);
  }

  // The Files tool docks the view of a computer in its own place; the layer gives it up.
  function put(entry, place) {
    if (active === entry) hide();
    placed = place ? entry : undefined;
    if (place) place.prepend(entry.files.el);
    entry.files.show(!!place);
  }

  function ready(entry) {
    return channelReady(entry.files.manager?.channel);
  }

  async function channelReady(channel) {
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
    directory, hide, get openPanel() { return !!active; },
    pause() {
      paused = true;
      for (const { link, files, transfers } of views.values()) {
        if (transfers.unfinished) continue;
        if (link.channel?.filesClient?.uploads === transfers) link.channel.filesClient = undefined;
        transfers.recover({ managerReplaced: true });
        files.detach({ reconnecting: !link.channel });
      }
    },
    resume() { paused = false; },
    put,
    overview(ids, owner) {
      if (ids.length) overviews.set(owner, ids);
      else overviews.delete(owner);
      const visible = new Set([...overviews.values()].flat());
      for (const { link, files } of views.values()) files.showDrives(visible.has(link.device.id));
    },
    // A first paste can open both file channels on demand.
    async waitForUpload(computer) {
      const entry = this.access(computer);
      if (entry && await ready(entry)) await channelReady(entry.transfers.channel);
    },
    // A computer's Files view once its file manager is open, or nothing.
    async whenReady(computer) {
      const link = source.link(computer), entry = link && view(link);
      return entry && await ready(entry) ? entry.files : undefined;
    },
    access: (computer) => { const link = source.link(computer); return link && view(link); },
    relabel() {
      for (const { files } of folders) files.relabel();
      for (const { files, transfers } of views.values()) {
        files.relabel();
        transfers.render();
      }
    },
    refresh() {
      for (const { files, link } of folders) {
        files.device = link.device;
        files.update();
      }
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
    clipboardOffer(link, number, text, stack) { view(link).offers.terminalClipboard(number, text, stack); },
    async usePath(row, action, path, resolved) {
      const link = row && source.link(row.computer);
      if (!link) return toast(t('files.disconnected'));
      const entry = view(link);
      const { signal } = entry.offers.scope;
      const connected = await ready(entry);
      if (signal.aborted) return;
      if (!connected) return toast(t('files.disconnected'));
      await entry.offers.useTerminalPath(action, row.wire, path, resolved);
    },
    // What a path in a terminal's output is on its computer, or nothing.
    async resolvePath(row, text) {
      const link = source.link(row.computer);
      if (!link) return null;
      const entry = view(link);
      return await ready(entry) ? entry.offers.resolveTerminalPath(row.wire, text) : null;
    },
    destroy() { for (const entry of views.values()) remove(entry); },
  };
}
