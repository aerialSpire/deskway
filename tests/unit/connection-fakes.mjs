class FakeChannel extends EventTarget {
  constructor(label) { super(); this.label = label; this.readyState = 'connecting'; this.sent = []; }
  send(d) { this.sent.push(typeof d === 'string' ? JSON.parse(d) : d); }
  open() { this.readyState = 'open'; this.dispatchEvent(new Event('open')); this.onopen?.(); }
  message(m) { const e = new Event('message'); e.data = m instanceof ArrayBuffer ? m : JSON.stringify(m); this.dispatchEvent(e); this.onmessage?.(e); }
  close() { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); this.onclose?.(); }
}

export class FakePeer {
  constructor(config) {
    this.config = config;
    this.channels = {};
    this.transceivers = [];
    this.signalingState = 'stable';
    this.connectionState = 'new';
    this.offers = 0;
    this.restarts = 0;
    this.remote = [];
    this.remoteCandidates = [];
    this.closed = false;
  }
  createDataChannel(label) { this.channels[label] = new FakeChannel(label); return this.channels[label]; }
  addTransceiver(kind, options) {
    const transceiver = { kind, ...options, receiver: {} };
    this.transceivers.push(transceiver);
    return transceiver;
  }
  async createOffer() { this.offers += 1; return { type: 'offer', sdp: `sdp${this.offers}` }; }
  async setLocalDescription(o) { this.localDescription = o; this.signalingState = 'have-local-offer'; }
  async setRemoteDescription(a) {
    await this.applyingAnswer;
    this.remote.push(a.sdp);
    this.signalingState = 'stable';
  }
  async getStats() { return this.report ?? new Map(); }
  restartIce() { this.restarts += 1; }
  getConfiguration() { return { ...this.config }; }
  setConfiguration(config) { this.config = config; }
  async addIceCandidate({ candidate }) { this.remoteCandidates.push(candidate); }
  close() { this.closed = true; }
  set(state) { this.connectionState = state; this.onconnectionstatechange(); }
  candidate(c) { this.onicecandidate({ candidate: { toJSON: () => ({ candidate: c }) } }); }
}

export function terminalListChange(previous, { epoch, terminals, groups }) {
  if (previous?.epoch !== epoch) previous = undefined;
  const old = new Map(previous?.terminals.map((row) => [row.id, row]));
  const order = terminals.map(({ id }) => id);
  const removed = [...old.keys()].filter((id) => !order.includes(id));
  return {
    terminals: terminals.filter((row) => JSON.stringify(row) !== JSON.stringify(old.get(row.id))),
    groups: JSON.stringify(groups) === JSON.stringify(previous?.groups) ? undefined : groups,
    removed: removed.length ? removed : undefined,
    order: previous && JSON.stringify(order) === JSON.stringify([...old.keys()]) ? undefined : order,
  };
}

export function deskReply({ t }) {
  if (t === 'desk-open') return { t: 'desk-opened' };
  if (t === 'desk-close') return { t: 'desk-closed', reason: 'held' };
}

// A clock whose timers run only when it is moved on.
export function fakeTimers() {
  let now = 0;
  let next = 1;
  const due = new Map();
  return {
    now: () => now,
    set: (fn, ms) => { due.set(next, { fn, at: now + ms }); return next++; },
    clear: (id) => due.delete(id),
    advance(ms) {
      now += ms;
      for (const [id, x] of [...due]) if (x.at <= now) { due.delete(id); x.fn(); }
    },
  };
}

export const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// Supply fresh transport counters so a real signal press is still live after other interaction.
export function reportHealth(peer, { rtt = 12, route = 'direct' } = {}) {
  let packets = 0;
  const local = route === 'relay' ? 'relay' : 'srflx';
  peer.getStats = async () => {
    packets += 10;
    return new Map([
      ['transport', { id: 'transport', type: 'transport', selectedCandidatePairId: 'pair', packetsReceived: packets }],
      ['pair', { id: 'pair', type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote', state: 'succeeded',
        nominated: true, currentRoundTripTime: rtt / 1000, packetsReceived: packets, responsesReceived: packets }],
      ['local', { id: 'local', type: 'local-candidate', candidateType: local, ...(route === 'relay' && { url: 'turn:relay.example:3478' }) }],
      ['remote', { id: 'remote', type: 'remote-candidate', candidateType: 'srflx' }],
    ]);
  };
}
