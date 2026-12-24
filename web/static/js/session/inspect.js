// What a device is asked beside its screen (docs/protocol.md, inspect): one request at a time is carried out there, in
// the order asked, and each answer comes in parts whose texts together are its JSON.
//
// Public surface: Inspector({ open, timers }): ask(op) → its result, or an Error with `code`; reset().
// `open()` gives a new channel on the device's one connection, or nothing while it may not be asked.
import { CHANNEL, validate } from '../core/proto.js';

// The host closes the channel on one more request than this waiting.
export const INSPECT_QUEUE = 16;
// Requests wait for each other there, so silence, not any one request's age, says it is stuck. A phone coming back to
// its computer can take a minute to answer.
export const INSPECT_SILENCE = 75_000;

const failure = (code, message = code) => Object.assign(new Error(message), { code });

export class Inspector {
  constructor({ open, timers }) {
    Object.assign(this, { open, timers, pending: new Map(), last: 0 });
  }

  ask(op) {
    if (this.pending.size >= INSPECT_QUEUE) return Promise.reject(failure('busy'));
    const channel = this.channel ??= this.connect();
    if (!channel) return Promise.reject(failure('unavailable'));
    const r = ++this.last;
    return new Promise((resolve, reject) => {
      this.pending.set(r, { resolve, reject, text: '', frame: JSON.stringify({ t: 'ask', r, op }) });
      if (channel.readyState === 'open') this.send(r);
      if (this.pending.size === 1) this.listen();
    });
  }

  connect() {
    const channel = this.open();
    if (!channel) return undefined;
    const current = (run) => (event) => { if (this.channel === channel) run(event); };
    channel.addEventListener('open', current(() => { for (const r of [...this.pending.keys()]) this.send(r); }));
    channel.addEventListener('message', current(({ data }) => this.receive(data)));
    channel.addEventListener('close', current(() => this.reset()));
    return channel;
  }

  send(r) {
    try { this.channel.send(this.pending.get(r).frame); }
    catch { this.settle(r, ({ reject }) => reject(failure('unavailable'))); }
  }

  receive(data) {
    let answer;
    try { answer = JSON.parse(data); } catch { /* malformed: refused below */ }
    if (validate(CHANNEL.INSPECT, answer, { direction: 'host->browser' })) return this.reset();
    const request = this.pending.get(answer.r);
    if (!request) return;
    request.text += answer.part;
    if (answer.more) return this.listen();
    let whole;
    try { whole = JSON.parse(request.text); } catch { return this.reset(); }
    this.settle(answer.r, ({ resolve, reject }) => whole?.error ? reject(failure(whole.error.code, whole.error.message)) : resolve(whole?.result));
  }

  settle(r, run) {
    const request = this.pending.get(r);
    this.pending.delete(r);
    this.listen();
    run(request);
  }

  // The silence is counted anew from every sign of life, while anything is waited for.
  listen() {
    this.timers.clear(this.timer);
    this.timer = this.pending.size ? this.timers.set(() => this.reset(), INSPECT_SILENCE) : undefined;
  }

  // Nothing asked before is waited for any more; the next question opens a channel of its own.
  reset() {
    const { channel, pending } = this;
    this.channel = undefined;
    this.pending = new Map();
    this.listen();
    if (channel && channel.readyState !== 'closed') channel.close();
    for (const { reject } of pending.values()) reject(failure('unavailable'));
  }
}
