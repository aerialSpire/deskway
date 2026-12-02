import { CAPS, FILE_TRANSFER_FRAME as FRAME, FILE_TRANSFER_HEADER as HEADER,
  FILE_TRANSFER_WINDOW as WINDOW, validate, CHANNEL } from '../proto.js';
import { shownError } from '../dialogs.js';
import { Credit } from './credit.js';
import { Sha256 } from './sha256.js';

const CHUNK = FRAME - HEADER;
const TIMEOUT = 30_000;
const contentError = (reason) => shownError({
  timeout: 'files.contentTimeout',
  disconnected: 'files.disconnected',
  changed: 'files.error.stale',
  size: 'files.error.io',
  protocol: 'files.error.io',
  integrity: 'files.transfer.integrity',
  expired: 'files.error.stale',
  cancelled: 'files.transfer.cancelled',
  not_regular: 'files.transfer.notRegular',
}[reason] ?? 'files.error.' + reason);

// The host runs one range at a time. A cancelled range releases the slot only after the host's
// terminal reply, so a seek cannot overtake its cancellation.
export class FileContent {
  constructor(channel) {
    this.channel = channel;
    this.queue = [];
    this.last = 0;
    channel.binaryType = 'arraybuffer';
    channel.addEventListener('open', () => this.next());
    channel.addEventListener('message', ({ data }) => this.receive(data));
    channel.addEventListener('close', () => this.close());
  }

  get ready() { return this.channel.readyState === 'open'; }

  async opened() {
    if (this.channel.readyState === 'connecting') {
      await new Promise((resolve, reject) => {
        const events = new AbortController();
        this.channel.addEventListener('open', () => {
          events.abort();
          resolve();
        }, { signal: events.signal });
        this.channel.addEventListener('close', () => {
          events.abort();
          reject(contentError('disconnected'));
        }, { signal: events.signal });
      });
    }
    if (!this.ready) throw contentError('disconnected');
    return this;
  }

  range(handle, offset, length) {
    return this.reader('range', { handle, offset, length }, length);
  }

  zip(entries) {
    return this.reader('zip_download', { entries });
  }

  save(handle, bytes, base, overwrite) {
    if (!this.ready) return Promise.reject(contentError('disconnected'));
    return new Promise((resolve, reject) => {
      this.queue.push({
        type: 'text_save', fields: { handle, size: bytes.length, base, overwrite },
        bytes, resolve, reject, sent: 0, credited: 0, credit: new Credit(WINDOW),
      });
      this.next();
    });
  }

  reader(type, fields, length) {
    if (!this.ready) throw contentError('disconnected');
    let task;
    const stream = new ReadableStream({
      start: (controller) => {
        task = { type, fields, length, controller, read: 0, taken: 0,
          chunks: [], credit: new Credit(WINDOW), hash: new Sha256() };
      },
      pull: () => {
        if (task.closed) return;
        if (!task.queued) {
          task.queued = true;
          this.queue.push(task);
          this.next();
        }
        return new Promise((resolve) => {
          task.pulled = resolve;
          this.deliver(task);
        });
      },
      cancel: () => this.cancel(task),
    }, { highWaterMark: 0 });
    return stream.getReader();
  }

  async bytes(handle, length) {
    const reader = this.range(handle, 0, length);
    const bytes = new Uint8Array(length);
    let offset = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes.set(value, offset);
        offset += value.length;
      }
      if (offset !== length) throw contentError('size');
      return bytes;
    } finally {
      reader.releaseLock();
    }
  }

  next() {
    if (this.active || !this.ready) return;
    const task = this.queue.shift();
    if (!task) return;
    this.active = task;
    task.id = ++this.last;
    this.touch(task);
    const start = JSON.stringify({ t: task.type, id: task.id, ...task.fields });
    if (new TextEncoder().encode(start).length > FRAME) {
      this.fail(task, 'limit');
      return;
    }
    try { this.channel.send(start); } catch { this.channel.close(); }
  }

  send(task, t, fields) {
    try { this.channel.send(JSON.stringify({ t, id: task.id, ...fields })); }
    catch { this.channel.close(); }
  }

  touch(task) {
    clearTimeout(task.timer);
    task.timer = setTimeout(() => {
      this.reject(task, 'timeout');
      this.cancel(task);
    }, TIMEOUT);
  }

  receive(data) {
    const task = this.active;
    if (!task) return;
    if (data instanceof ArrayBuffer) {
      if (task.cancelled) return;
      if (data.byteLength <= HEADER || data.byteLength > FRAME) return this.protocol(task);
      const header = new DataView(data);
      const chunk = new Uint8Array(data, HEADER);
      if (!task.started || header.getUint32(0) !== task.id || header.getBigUint64(4) !== BigInt(task.read) ||
          (task.length !== undefined && chunk.length !== Math.min(CHUNK, task.length - task.read)) ||
          !task.credit.take(chunk.length)) {
        return this.protocol(task);
      }
      task.read += chunk.length;
      task.hash.update(chunk);
      task.chunks.push(chunk);
      this.touch(task);
      this.deliver(task);
      return;
    }
    let m;
    if (typeof data === 'string' && data.length <= FRAME) {
      try { m = JSON.parse(data); } catch { /* invalid frame */ }
    }
    if (validate(CHANNEL.FILE_CONTENT, m, { direction: 'host->browser' }) || m.id !== task.id) return this.protocol(task);
    if (task.cancelled) {
      if (['error', 'timeout', 'done', 'text_changed', 'text_saved'].includes(m.t)) this.end(task);
      return;
    }
    this.touch(task);
    if (m.t === 'error' || m.t === 'timeout') {
      this.fail(task, m.why || 'timeout');
      return;
    }
    if (task.type === 'text_save') return this.receiveSave(task, m);
    if (m.t === 'zip_progress' && task.type === 'zip_download') return;
    if (m.t === 'done') {
      if (!task.verified || m.offset !== task.length) return this.protocol(task);
      this.end(task);
      return;
    }
    if (m.t === 'stream_ready' && !task.started && m.size === task.length) {
      task.started = true;
      this.send(task, 'start', { offset: 0 });
    } else if (m.t === 'finish' && !task.verified && task.taken === task.read && m.offset === task.read &&
               (task.length === undefined || task.length === m.offset) &&
               task.hash.finish() === m.sha256) {
      task.length = m.offset;
      task.verified = true;
      this.send(task, 'done', { offset: m.offset });
      this.deliver(task);
    } else this.protocol(task);
  }

  receiveSave(task, m) {
    if (m.t === 'text_changed' || (m.t === 'text_saved' && task.finished && m.offset === task.bytes.length)) {
      task.resolve(m);
      this.end(task);
      return;
    }
    if (m.t === 'ready' && !task.started && m.size === task.bytes.length && m.offset === 0) {
      task.started = true;
    } else if (m.t === 'ack' && task.started && m.offset > task.credited && m.offset <= task.sent &&
        task.credit.acknowledge(m.offset - task.credited)) {
      task.credited = m.offset;
    } else return this.protocol(task);
    while (task.sent < task.bytes.length) {
      const chunk = task.bytes.subarray(task.sent, task.sent + CHUNK);
      if (!task.credit.take(chunk.length)) break;
      const frame = new Uint8Array(HEADER + chunk.length);
      const header = new DataView(frame.buffer);
      header.setUint32(0, task.id);
      header.setBigUint64(4, BigInt(task.sent));
      frame.set(chunk, HEADER);
      try { this.channel.send(frame.buffer); }
      catch { this.channel.close(); return; }
      task.sent += chunk.length;
    }
    if (!task.finished && task.credited === task.bytes.length) {
      const hash = new Sha256();
      hash.update(task.bytes);
      task.finished = true;
      this.send(task, 'finish', { offset: task.bytes.length, sha256: hash.finish() });
    }
  }

  deliver(task) {
    if (!task.pulled || task.closed) return;
    const chunk = task.chunks.shift();
    if (chunk) {
      task.taken += chunk.length;
      task.credit.acknowledge(chunk.length);
      task.controller.enqueue(chunk);
      this.send(task, 'ack', { offset: task.taken });
    } else if (task.verified) {
      task.controller.close();
      task.closed = true;
    } else return;
    task.pulled?.();
    task.pulled = null;
  }

  cancel(task) {
    if (task.cancelled) return;
    clearTimeout(task.timer);
    task.closed = task.cancelled = true;
    if (task.chunks) task.chunks.length = 0;
    task.pulled?.();
    task.pulled = null;
    if (this.active === task) this.send(task, 'cancel');
    else this.queue = this.queue.filter((item) => item !== task);
  }

  protocol(task) {
    this.channel.close();
    this.fail(task, 'protocol');
  }

  reject(task, reason) {
    if (!task.closed) {
      const error = contentError(reason);
      if (task.reject) task.reject(error);
      else task.controller.error(error);
    }
    task.closed = true;
    task.pulled?.();
    task.pulled = null;
  }

  fail(task, reason) {
    this.reject(task, reason);
    this.end(task);
  }

  end(task) {
    clearTimeout(task.timer);
    if (this.active === task) this.active = null;
    this.next();
  }

  close() {
    const waiting = this.queue.splice(0);
    for (const task of waiting) this.fail(task, 'disconnected');
    if (this.active) this.fail(this.active, 'disconnected');
  }
}
