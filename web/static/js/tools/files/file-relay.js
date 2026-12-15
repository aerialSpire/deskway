import { entryOpen } from '../../ui/controls.js';
import { fileErrorText } from '../../models/file-error.js';
import { h } from '../../core/dom.js';
import { dialog } from '../../ui/page-dialogs.js';
import { shownError } from '../../ui/dialogs.js';
import { fmtSize, t } from '../../core/i18n.js';
import { state } from '../../frames/app/state.js';
import { pageComputers } from '../../session/computers.js';
import { supportsWorkspace } from '../../session/workspace-link.js';
import { FileManager } from '../../session/file-manager.js';
import { fileTransferView } from '../../ui/transfer-list.js';
import { folderPicker } from '../../ui/folder-picker.js';
import { folderTargets } from '../../session/folder-upload.js';
import { computerState, statusFor } from '../../ui/computer-status.js';

function computerPicker(source, signal) {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (device) => {
      signal.removeEventListener('abort', abort);
      overlay.remove();
      resolve(device);
    };
    const abort = () => finish(null);
    const devices = state.devices.filter((device) => device.id !== source);
    const list = h('div', { class: 'list plain folder-list', role: 'list' }, devices.map((device) => {
      const status = statusFor(pageComputers, device);
      const supported = supportsWorkspace(device);
      return h('div', { class: 'list-row dense folder-choice', role: 'listitem' },
        entryOpen(device.name || device.machine?.name || device.id, () => finish(device),
          !supported || ['offline', 'blocked', 'locked'].includes(status.state)),
        h('span', {}, !supported && status.state !== 'offline' ? t('files.relayUnsupported') : computerState(status, device)));
    }));
    const overlay = dialog(t('files.send'), h('div', {},
      h('p', {}, t('files.relayExplanation')), list,
      devices.length ? null : h('p', {}, t('files.relayNoComputers')),
    ), [{ label: t('common.cancel'), run: abort }]);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function openDestination({ device, transfersReady, ended, computers = pageComputers }) {
  const link = computers.link(device.id);
  if (!link) { ended('no_terminal'); return; }
  let manager, uploads, own, channel;
  let stopState, stopEnd, release, finished;
  const stop = (reason) => {
    if (finished) return;
    finished = true;
    stopState();
    stopEnd();
    if (own) {
      if (channel.filesClient?.manager === manager) channel.filesClient = undefined;
      manager?.close();
      uploads?.destroy();
    }
    release?.();
    if (reason) ended(reason);
  };
  const ready = () => {
    if (manager?.ready && uploads.ready) transfersReady({ manager, uploads });
  };
  const update = () => {
    if (link.channel?.access?.reason) { stop(link.channel.access.reason); return; }
    if (!link.ready || manager) return;
    channel = link.channel;
    if (channel.filesClient) {
      ({ manager, uploads } = channel.filesClient);
      ready();
      if (!manager.ready || !uploads.ready) stop('failed');
      return;
    }
    own = true;
    uploads = fileTransferView(null, { connected: () => link.ready, update: ready,
      uploaded: () => {}, reopen: () => stop('failed') });
    manager = new FileManager(channel.openFileManager(), () => {
      if (manager.ready) ready();
      else stop('failed');
    });
    channel.filesClient = { manager, uploads };
    uploads.attach(channel.openTransfers());
  };
  stopState = link.on('workspace', update);
  stopEnd = link.on('ended', ({ reason }) => stop(reason));
  release = computers.use(device.id);
  update();
  return stop;
}

class RelayFile {
  constructor(name, size, reader) {
    Object.assign(this, { name, size, reader, lastModified: 0, offset: 0 });
  }

  slice(from, to) {
    return { arrayBuffer: async () => {
      if (from !== this.offset) throw new Error('Relay offset changed');
      const { value } = await this.reader.read();
      if (!value || value.length !== to - from) throw new Error('Relay size changed');
      this.offset = to;
      if (to === this.size && !(await this.reader.read()).done) throw new Error('Relay size changed');
      return value.slice().buffer;
    } };
  }
}

export async function sendToComputer(view, rows) {
  const source = view.manager?.channel;
  if (!view.ready) return;
  const title = t('files.send');
  let task;
  let manager;
  let releaseDestination;
  let reader;
  let sourceMeta;
  let destination;
  let aborted;
  let cancelled = false;
  const batch = { relay: true };
  const stop = new AbortController();
  const cancel = () => {
    cancelled = true;
    aborted?.('cancelled');
    stop.abort();
    destination?.uploads.cancelBatch(batch);
    void reader?.cancel().catch(() => {});
    releaseDestination?.();
  };
  source.addEventListener('close', cancel);
  try {
    const device = await computerPicker(view.device.id, stop.signal);
    if (!device || cancelled) return;
    manager = view.manager;
    const content = view.content;
    task = view.transfers.operation(title, cancel, '', { direction: 'relay', destination: device.name });
    task.update(t('common.loading'));
    const failure = new Promise((_, reject) => {
      aborted = (reason) => {
        reject(new Error(reason || 'failed'));
        stop.abort();
      };
    });
    failure.catch(() => {});
    destination = await Promise.race([
      failure,
      new Promise((resolve) => { releaseDestination = openDestination({ device, transfersReady: resolve, ended: aborted }); }),
    ]);
    const dir = await Promise.race([failure, folderPicker(destination.manager, {
      title, signal: stop.signal, accept: t('files.sendHere'), space: (volume) => view.space(volume),
    })]);
    if (!dir) { cancel(); task.finish(t('files.transfer.cancelled'), 'muted'); return; }
    const entries = [];
    const treeJob = await view.actions.run(title, { kind: 'tree', entries: rows.map((row) => row.ref) },
      ({ tree }) => { if (tree) entries.push(...tree); }, stop.signal);
    if (!treeJob || !['done', 'partial'].includes(treeJob.state)) throw shownError('files.jobState.failed');
    const locate = folderTargets(destination.manager, dir);
    let bytes = 0;
    let skipped = 0;
    let count = 0;
    for (const item of entries) {
      if (cancelled) break;
      const folder = item.kind === 'folder';
      const parts = folder ? item.relative : item.relative.slice(0, -1);
      const target = await Promise.race([failure, locate(parts)]);
      if (!folder) {
        sourceMeta = await manager.request('content_open', { entry: item.entry, purpose: 'relay' }, 'content');
        reader = content.range(sourceMeta.handle, 0, sourceMeta.size);
        if (!sourceMeta.size && !(await reader.read()).done) throw new Error('size');
        const file = new RelayFile(item.relative.at(-1), sourceMeta.size, reader);
        const why = await Promise.race([failure, new Promise((resolve) => {
          batch.complete = resolve;
          if (!destination.uploads.ready) resolve('disconnected');
          else destination.uploads.uploadTree([{ path: target.path, stamp: target.stamp, file }], batch);
        })]);
        if (why && why !== 'skipped') throw new Error(why);
        if (why) skipped++;
        else bytes += sourceMeta.size;
        await reader.cancel().catch(() => {});
        reader.releaseLock();
        reader = null;
        await manager.request('content_close', { handle: sourceMeta.handle });
        sourceMeta = null;
      }
      count++;
      task.update(t('files.jobProgress', { n: count, size: fmtSize(bytes), skipped, failed: treeJob.counts.failed }));
    }
    task.finish(t(cancelled ? 'files.transfer.cancelled' : 'files.jobState.' + treeJob.state),
      cancelled ? 'muted' : treeJob.state === 'partial' ? 'bad' : 'ok');
  } catch (error) {
    const why = fileErrorText(error, t('files.error.io'));
    task?.finish(cancelled ? t('files.transfer.cancelled') : t('files.relayFailed', { why }), cancelled ? 'muted' : 'bad');
  } finally {
    source.removeEventListener('close', cancel);
    if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (sourceMeta) void manager.request('content_close', { handle: sourceMeta.handle }).catch(() => {});
    releaseDestination?.();
  }
}
