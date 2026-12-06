import { CHANNEL, FILE_MANAGER_MAX_BYTES, validate } from '../proto.js';
import { shownError } from '../dialogs.js';

const DEADLINE = 35_000;

export class FileManager {
  constructor(channel, changed) {
    this.channel = channel;
    this.pending = new Map();
    this.last = 0;
    channel.addEventListener('open', changed);
    channel.addEventListener('message', ({ data }) => this.receive(data));
    channel.addEventListener('close', () => {
      this.close();
      changed();
    });
  }

  get ready() { return this.channel.readyState === 'open'; }

  request(t, fields = {}, expects = 'ok', { waitForReply = false } = {}) {
    if (!this.ready) return Promise.reject(shownError('files.disconnected'));
    const r = ++this.last;
    return new Promise((resolve, reject) => {
      // Autocomplete serializes wire requests. A local timeout would release its slot
      // while the host still has the request, so wait for the reply or channel close.
      const timer = waitForReply ? undefined : setTimeout(() => this.settle(r, null, 'io'), DEADLINE);
      this.pending.set(r, { resolve, reject, expects, timer });
      const frame = JSON.stringify({ t, r, ...fields });
      if (new TextEncoder().encode(frame).byteLength > FILE_MANAGER_MAX_BYTES) {
        this.settle(r, null, 'limit');
        return;
      }
      try { this.channel.send(frame); }
      catch { this.settle(r, null, 'io'); }
    });
  }

  receive(data) {
    let reply;
    if (typeof data === 'string' && data.length <= FILE_MANAGER_MAX_BYTES) {
      try { reply = JSON.parse(data); } catch { /* malformed frame */ }
    }
    if (validate(CHANNEL.FILE_MANAGER, reply, { direction: 'host->browser' })) {
      this.close();
      this.channel.close();
      return;
    }
    this.settle(reply.r, reply, reply.t === 'error' ? reply.why : null);
  }

  settle(r, reply, why) {
    const pending = this.pending.get(r);
    if (!pending) return;
    this.pending.delete(r);
    clearTimeout(pending.timer);
    if (why || reply?.t !== pending.expects) {
      const error = shownError(why === 'disconnected' ? 'files.disconnected' : `files.error.${why || 'io'}`);
      error.why = why || 'io';
      pending.reject(error);
    } else pending.resolve(reply);
  }

  close() {
    for (const r of this.pending.keys()) this.settle(r, null, 'disconnected');
  }
}
