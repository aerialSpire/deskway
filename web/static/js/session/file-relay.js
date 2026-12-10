import { h } from '../dom.js';
import { dialog, shownError } from '../dialogs.js';
import { randomId } from '../env.js';
import { updateID } from '../host-key.js';
import { fmtSize, t } from '../i18n.js';
import { CAPS, Control, PROTOCOL_VERSION, CHANNEL } from '../proto.js';
import { state } from '../state.js';
import { Connection } from './connection.js';
import { FileManager } from './file-manager.js';
import { FileTransfers } from './file-transfers.js';
import { folderPicker } from './folder-picker.js';
import { folderTargets } from './folder-upload.js';

export const relayConnections = new Map();
const support = (caps) => !!caps?.includes(CAPS.WORKSPACE);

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
    const list = h('div', { class: 'list plain folder-list', role: 'list' }, devices.map((device) =>
      h('div', { class: 'list-row dense folder-choice', role: 'listitem' },
        h('button', { class: 'btn text files-name', type: 'button', disabled: !device.online || !support(device.caps),
          onclick: () => finish(device),
        }, h('bdi', {}, device.name || device.machine?.name || device.id)),
        h('span', {}, t(!device.online ? 'files.relayOffline' : support(device.caps) ? 'files.relayOnline' : 'files.relayUnsupported')))));
    const overlay = dialog(t('files.send'), h('div', {},
      h('p', {}, t('files.relayExplanation')), list,
      devices.length ? null : h('p', {}, t('files.relayNoComputers')),
    ), [{ label: t('common.cancel'), run: abort }]);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function openDestination(source, device, transfersReady, ended) {
  const connection = new Connection({
    id: randomId(), device, mode: 'data', page: `+${updateID()}`, deps: source.deps,
  });
  let manager, hello;
  const uploads = new FileTransfers(null, () => connection.state === 'active', () => {
    if (manager?.ready && uploads.ready) transfersReady({ manager, uploads });
  }, () => {}, () => connection.end('failed'));
  // Conflicts are displayed in the existing dialog layer even when this transfer list has no strip.
  relayConnections.set(connection.id, connection);
  connection.on('ended', (result) => {
    relayConnections.delete(connection.id);
    manager?.close();
    uploads.destroy();
    ended(result.reason);
  });
  connection.on('channels', ({ input }) => {
    const sayHello = () => input.send(JSON.stringify({ t: Control.HELLO, version: PROTOCOL_VERSION, caps: [] }));
    input.addEventListener('open', sayHello);
    input.addEventListener('message', ({ data }) => {
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message.t === Control.HELLO) {
        hello = message.version === PROTOCOL_VERSION && support(message.caps);
        if (!hello) connection.end('failed');
        return;
      }
      if (!hello || message.t !== Control.WORKSPACE_ACCESS || manager) return;
      if (message.reason) {
        connection.end(message.reason);
        return;
      }
      manager = new FileManager(connection.pc.createDataChannel(CHANNEL.FILE_MANAGER), () => {
        if (manager.ready && uploads.ready) transfersReady({ manager, uploads });
        if (!manager.ready && !connection.ended) connection.end('failed');
      });
      uploads.attach(connection.pc.createDataChannel(CHANNEL.FILE_TRANSFER));
    });
  });
  void connection.start().catch(() => connection.end('failed'));
  return connection;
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
  const source = view.s.connection;
  if (source.ended) return;
  const title = t('files.send');
  let task;
  let manager;
  let connection;
  let reader;
  let sourceMeta;
  let destination;
  let aborted;
  let cancelled = false;
  const batch = {};
  const stop = new AbortController();
  const cancel = () => {
    cancelled = true;
    aborted?.('cancelled');
    stop.abort();
    destination?.uploads.cancelBatch(batch);
    void reader?.cancel().catch(() => {});
    connection?.end('closed');
  };
  source.on('ended', cancel);
  try {
    const device = await computerPicker(view.s.device.id, stop.signal);
    if (!device || cancelled) return;
    manager = view.manager;
    const content = view.content;
    task = view.transfers.operation(title, cancel);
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
      new Promise((resolve) => { connection = openDestination(source, device, resolve, aborted); }),
    ]);
    const dir = await Promise.race([failure, folderPicker(destination.manager, {
      title, signal: stop.signal, accept: t('files.sendHere'), space: (volume) => view.space(volume),
    })]);
    if (!dir) { cancel(); task.finish(t('files.transfer.cancelled')); return; }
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
    const why = error.shown ? error.message : t('files.error.io');
    task?.finish(cancelled ? t('files.transfer.cancelled') : t('files.relayFailed', { why }), cancelled ? 'muted' : 'bad');
  } finally {
    source.off('ended', cancel);
    if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (sourceMeta) void manager.request('content_close', { handle: sourceMeta.handle }).catch(() => {});
    connection?.end('closed');
  }
}
