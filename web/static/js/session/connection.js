// A session's connection (docs/session-lifecycle.md): the peer connection, its negotiation, the
// state and its two deadlines, attaching again when the signaling socket comes back, and the end.
// Everything else in the session reads the state from here and asks this to end.
//
// Public surface:
//   new Connection({ id, device, force, deps })   device: the device list entry, deps: see connection-deps.js
//   connection.start()                             challenge, offer, answer; connecting
//   connection.end(reason)                         this side ends, however (a person, a
//                                                  deadline, the peer connection or the control
//                                                  channel failing): the computer is told
//   connection.state, connection.cause             connecting | active | recovering | ended;
//                                                  why it is not active: network | host | server
//   connection.channels                            control as input, and the channels for its view
//   connection.on(event, fn)                       'state' { state, cause }, 'channels',
//                                                  'track' (the RTCTrackEvent),
//                                                  'ended' { reason, by, same, controller, via,
//                                                  established, cause }
//   connection.onSignal(m)                         ice, nonce, attached, presence, answer, candidate, bye
//   connection.onSocketUp(), onSocketDown()        the signaling socket came back or is gone
//   connection.restart()                           an ICE restart (the next epoch)
//   connection.useRelay(on)                        choose the relay or automatic path selection
//   connection.relayOnly, connection.canRelay       relay-only policy and TURN availability
//   connection.epoch
//
// With a missing login key or a failed answer proof the page ends its attempt.
import { CAPS, Control, Signal, REASONS, takeover } from '../proto.js';
import { connections } from './connections.js';

// 30 s to connect (from the challenge) and 30 s to recover (from entering recovering), the same
// on both ends.
export const DEADLINE_MS = 30000;
const ICE_REFRESH_MS = 1000;

const OWN_REASONS = { forged: 'auth' };

function fingerprints(sdp) {
  return (sdp.match(/^a=fingerprint:[^\r\n]+/gm) || []).map((value) => value.trim()).sort().join('\n');
}

export function supportsUnified(device) {
  return takeover(device.caps);
}

export class Connection {
  constructor({ id, device, force = false, mode = 'desktop', page, deps }) {
    this.id = id;
    this.device = device.id;
    this.offersAudio = mode !== 'data' && device.caps?.includes(CAPS.AUDIO);
    if (device.caps?.includes(CAPS.DESK) && mode !== 'data') {
      const wanted = deps.chosenDisplay?.(device.id);
      if (wanted && device.displays?.some((d) => d.id === wanted)) this.display = wanted;
    }
    this.force = !!force;
    this.mode = mode;
    this.page = page;
    this.deps = deps;
    this.state = 'connecting';
    this.handlers = {};
    this.channels = null;
    this.pc = null;
    this.relayOnly = false;
    // The negotiation waited for: its number, and whether its answer came.
    this.epoch = 0;
    this.answered = false;
    this.offerSdp = null;
    // The last negotiation message (challenge, offer or restart), sent again when the computer
    // or this page's socket is back while it is still unanswered.
    this.outstanding = null;
    // This epoch's own candidates; they follow its description, also when that is sent again.
    this.candidates = [];
    this.described = false;
    // This epoch's incoming candidates; null once its answer has been applied.
    this.pendingRemoteCandidates = [];
    this.nonce = null;
    this.waitNonce = null;
    this.view = null;
    this.authKind = null;
    // The server has answered for this session (a nonce came): it knows it, so a new socket
    // attaches it; until then a new socket asks the challenge again.
    this.heard = false;
    this.established = false;
    this.hostAway = false;
    this.serverDown = false;
    this.timer = null;
    this.syncRetry = null;
    this.syncAttempts = 0;
    this.waitInitialIce = null;
    this.refresh = null;
  }

  on(event, fn) { (this.handlers[event] ||= []).push(fn); return this; }

  off(event, fn) { this.handlers[event] = this.handlers[event]?.filter((handler) => handler !== fn); }

  emit(event, v) { for (const fn of this.handlers[event] || []) fn(v); }

  get ended() { return this.state === 'ended'; }

  get cause() { return this.serverDown ? 'server' : this.hostAway ? 'host' : 'network'; }

  get canRelay() {
    return this.pc?.getConfiguration().iceServers.some(({ urls }) =>
      [].concat(urls).some((url) => /^turns?:/.test(url))) ?? false;
  }

  setState(state) {
    this.state = state;
    this.emit('state', { state, cause: this.cause });
  }

  // The one deadline running now: connecting or recovering, 30 s; none while active.
  arm() {
    this.deps.timers.clear(this.timer);
    this.timer = this.deps.timers.set(() => this.end('failed'), DEADLINE_MS);
  }

  send(m) { this.deps.socket.send(m); }

  // ---- negotiation ----

  async start() {
    if (this.ended) return;
    connections.add(this);
    this.setState('connecting');
    if (this.ended) return;
    this.arm();
    // The server sends the session's ICE before it forwards each challenge to the computer;
    // the connect deadline bounds the wait.
    const initialIce = new Promise((resolve) => {
      this.waitInitialIce = (ice) => {
        this.waitInitialIce = null;
        resolve(ice);
      };
    });
    this.challenge();
    const ice = await initialIce;
    if (this.ended) return;
    const pc = new this.deps.Peer({ iceServers: ice });
    this.pc = pc;
    const input = pc.createDataChannel(this.mode === 'data' ? 'control' : 'input');
    if (this.mode !== 'data') {
      const transceiver = pc.addTransceiver?.('video', { direction: 'recvonly' });
      if (transceiver) {
        if ('playoutDelayHint' in transceiver.receiver) transceiver.receiver.playoutDelayHint = 0;
        if ('jitterBufferTarget' in transceiver.receiver) transceiver.receiver.jitterBufferTarget = 0;
      }
      if (this.offersAudio) this.audioTransceiver = pc.addTransceiver('audio', { direction: 'recvonly' });
    }
    this.channels = this.mode === 'data'
      ? { input, terminal: pc.createDataChannel('terminal') }
      : { input, move: pc.createDataChannel('move', { ordered: false, maxRetransmits: 0 }), file: pc.createDataChannel('file') };
    this.emit('channels', this.channels);
    input.addEventListener('open', () => this.onChannelOpen());
    input.addEventListener('message', (e) => this.onControl(e.data));
    // A closed control channel ends the session at once (an `end` before it said why); the
    // computer is told, as for every end.
    input.addEventListener('close', () => this.end('failed'));
    pc.ontrack = (e) => this.emit('track', e);
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const m = { type: Signal.CANDIDATE, session: this.id, candidate: e.candidate.toJSON() };
      this.candidates.push(m);
      if (this.described) this.send(m);
    };
    pc.onconnectionstatechange = () => this.onPeerState();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.offerSdp = pc.localDescription.sdp;
    this.view = await this.deps.view?.();
    await this.offer();
  }

  // Asks the computer for its nonce (again, when the first may not have arrived: the computer
  // gives the same one until it is used).
  challenge() {
    this.nonce = null;
    this.outstanding = { type: Signal.CHALLENGE, session: this.id, device: this.device };
    this.send(this.outstanding);
  }

  nextNonce() {
    return this.nonce ? Promise.resolve(this.nonce) : new Promise((resolve) => { this.waitNonce = resolve; });
  }

  // Each new admission uses a fresh MAC over the host nonce and the offer.
  async offer() {
    const nonce = await this.nextNonce();
    if (this.ended) return;
    let auth;
    try {
      auth = await this.deps.sign({
        hostId: this.device, session: this.id, nonce, sdp: this.offerSdp, force: this.force,
        ...(this.mode === 'unified' && { mode: this.mode }),
        ...(this.page && { page: this.page, mode: this.mode }),
      });
    } catch (e) {
      this.end(e && e.message === 'nokey' ? 'nokey' : 'failed');
      return;
    }
    if (this.ended) return;
    this.authKind = auth ? auth.k : null;
    this.offerProof = auth;
    const offer = { type: Signal.OFFER, session: this.id, device: this.device, epoch: 0, sdp: this.offerSdp, view: this.view, force: this.force, auth };
    if (this.mode === 'unified') offer.mode = this.mode;
    if (this.display) offer.display = this.display;
    this.describe(offer);
  }

  // Sends this epoch's description, then its candidates found so far.
  describe(m) {
    this.outstanding = m;
    this.send(m);
    this.described = true;
    for (const c of this.candidates) this.send(c);
  }

  // Only when a restart can go out now, so the choice never claims a policy not applied.
  useRelay(on) {
    if (this.state !== 'active' || on === this.relayOnly || this.hostAway || !this.deps.socket.isOpen()) return;
    this.relayOnly = on;
    this.restart();
  }

  // An ICE restart on the same peer connection: new ICE credentials, the same DTLS, so the
  // computer takes it without a new proof. It replaces any restart still unanswered. While the
  // socket is down or the computer away it waits: attaching again, or the computer coming back,
  // restarts afresh.
  async restart() {
    const pc = this.pc;
    if (!pc || (this.state !== 'active' && this.state !== 'recovering')) return;
    if (this.hostAway || !this.deps.socket.isOpen() || this.refresh) return;
    const epoch = ++this.epoch;
    const recovering = this.state === 'recovering';
    // Fresh relay credentials and the nearest relay now; without an answer in time, the
    // configuration it has.
    const ice = await new Promise((resolve) => {
      const done = (ice) => {
        this.deps.timers.clear(timeout);
        this.refresh = null;
        resolve(ice);
      };
      const timeout = this.deps.timers.set(() => done(null), ICE_REFRESH_MS);
      this.refresh = { epoch, done };
      this.send({ type: Signal.ICE, session: this.id, epoch });
    });
    if (this.ended || epoch !== this.epoch || this.hostAway || !this.deps.socket.isOpen() || (recovering && this.state !== 'recovering')) return;
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), ...(ice && { iceServers: ice }),
        iceTransportPolicy: this.relayOnly ? 'relay' : 'all' });
    } catch { /* restart with the current configuration */ }
    this.answered = false;
    this.described = false;
    this.candidates = [];
    this.pendingRemoteCandidates = [];
    pc.restartIce();
    const offer = await pc.createOffer();
    if (epoch !== this.epoch || this.ended) return;
    await pc.setLocalDescription(offer);
    if (epoch !== this.epoch || this.ended) return;
    this.offerSdp = pc.localDescription.sdp;
    this.describe({ type: Signal.RESTART, session: this.id, epoch, sdp: this.offerSdp });
  }

  // The computer is reachable again (attached, or its presence back): what was asked and not
  // answered may be lost. Recovering restarts afresh; connecting asks again.
  reachable() {
    if (this.syncRetry !== null) return;
    if (this.state === 'recovering') this.restart();
    else if (this.state === 'connecting' && this.outstanding && !this.answered) {
      if (this.outstanding.type === Signal.CHALLENGE) this.challenge();
      else this.describe(this.outstanding);
    }
  }

  async onAnswer(m) {
    if (m.epoch !== this.epoch || this.answered) return;
    this.answered = true;
    const pc = this.pc;
    const verdict = await this.deps.verify({ hostId: this.device, session: this.id, offerSdp: this.offerSdp, answerSdp: m.sdp, auth: m.auth || {},
      ...(this.page && { force: this.force, mode: this.mode, proof: this.offerProof }) });
    if (this.ended || m.epoch !== this.epoch) return;
    if (verdict === 'bad') { this.end('forged'); return; }
    const fingerprint = fingerprints(m.sdp);
    if (this.answerFingerprint !== undefined && this.answerFingerprint !== fingerprint) {
      this.end('forged');
      return;
    }
    this.answerFingerprint = fingerprint;
    if (pc.signalingState !== 'have-local-offer') return;
    await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
    if (this.ended || m.epoch !== this.epoch) return;
    const pending = this.pendingRemoteCandidates;
    this.pendingRemoteCandidates = null;
    for (const candidate of pending) this.addRemoteCandidate(candidate);
  }

  addRemoteCandidate(candidate) {
    this.pc.addIceCandidate(candidate).catch(() => { /* a stale candidate */ });
  }

  // ---- what the server and the computer say ----

  onSignal(m) {
    if (this.ended) return;
    switch (m.type) {
      case Signal.NONCE:
        this.heard = true;
        this.nonce = m.nonce;
        if (this.waitNonce) { this.waitNonce(m.nonce); this.waitNonce = null; }
        break;
      case Signal.ICE:
        if (m.session !== this.id || !Array.isArray(m.ice)) break;
        if (m.epoch === 0) this.waitInitialIce?.(m.ice);
        else if (this.refresh?.epoch === m.epoch) this.refresh.done(m.ice);
        break;
      case Signal.ATTACHED:
      case Signal.PRESENCE:
        this.serverDown = false;
        this.hostAway = m.host === 'away';
        this.emit('state', { state: this.state, cause: this.cause });
        if (!this.hostAway) this.reachable();
        break;
      case Signal.ANSWER:
        this.onAnswer(m);
        break;
      case Signal.CANDIDATE:
        if (this.pendingRemoteCandidates) this.pendingRemoteCandidates.push(m.candidate);
        else this.addRemoteCandidate(m.candidate);
        break;
      case Signal.BYE:
        this.onBye(m);
        break;
    }
  }

  onBye(m) {
    if (m.reason === 'sync_pending' && this.state === 'connecting') {
      if (this.syncRetry !== null) return;
      if (this.syncAttempts < 6) {
        this.syncAttempts++;
        const retryOffer = this.outstanding?.type === Signal.OFFER;
        this.heard = false;
        this.described = false;
        this.syncRetry = this.deps.timers.set(() => {
          this.syncRetry = null;
          this.challenge();
          if (retryOffer) this.offer();
        }, 500);
        return;
      }
    }
    this.finish(m.reason, { by: m.by, same: m.same, controller: m.controller, via: m.host_ended ? 'end' : 'bye' });
  }

  onControl(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === Control.END) this.finish(m.reason, { by: m.by, same: m.same, via: 'end' });
  }

  onChannelOpen() {
    if (this.ended) return;
    this.established = true;
    this.deps.timers.clear(this.timer);
    this.setState('active');
  }

  // The peer connection is the authority on whether the session lives. Established, the path
  // lost (`disconnected`, and `failed` alike: a phone back from the background often reports
  // `failed` at once, and a restart may still bring it back) is recovering: an ICE restart on
  // this same connection, ended only by the recover deadline. A `failed` while recovering
  // restarts again once the restart before it was answered. Never established, `failed` ends it.
  onPeerState() {
    if (this.ended) return;
    const st = this.pc.connectionState;
    if (st === 'connected' && this.state === 'recovering') {
      this.deps.timers.clear(this.timer);
      this.setState('active');
    } else if ((st === 'disconnected' || st === 'failed') && this.state === 'active') {
      this.arm();
      this.relayOnly = false;
      this.setState('recovering');
      this.restart();
    } else if (st === 'failed' && this.state === 'recovering') {
      if (this.answered) this.restart();
    } else if (st === 'failed') {
      this.end('failed');
    }
  }

  // A new socket: a session the server has answered for is attached to it; one it has not
  // answered for asks its challenge again (never attach then: what went out on the old socket
  // may arrive after it, and the attach would be answered gone).
  onSocketUp() {
    if (this.ended) return;
    this.serverDown = false;
    if (this.heard) this.send({ type: Signal.ATTACH, session: this.id, device: this.device });
    else if (this.syncRetry === null) this.challenge();
    this.emit('state', { state: this.state, cause: this.cause });
  }

  onSocketDown() {
    if (this.ended) return;
    this.serverDown = true;
    this.emit('state', { state: this.state, cause: this.cause });
  }

  // ---- the end ----

  // This side ends the session, however it ends, and tells the computer: always through the
  // server (a socket being renewed sends it on the new one), and also on the control channel
  // while it is open. Whichever arrives first ends it there.
  end(reason) {
    if (this.ended) return;
    const wire = REASONS.includes(reason) ? reason : OWN_REASONS[reason] || 'left';
    const input = this.channels && this.channels.input;
    if (input && input.readyState === 'open') {
      try { input.send(JSON.stringify({ t: Control.END, reason: wire })); } catch { /* closing anyway */ }
    }
    this.send({ type: Signal.BYE, session: this.id, reason: wire });
    this.finish(reason, { via: 'local' });
  }

  // The session is over: nothing more is sent or taken.
  finish(reason, { by, same, controller, via }) {
    if (this.ended) return;
    this.deps.timers.clear(this.timer);
    this.deps.timers.clear(this.syncRetry);
    this.refresh?.done(null);
    this.waitInitialIce?.(null);
    if (this.waitNonce) { this.waitNonce(null); this.waitNonce = null; }
    const cause = this.cause;
    this.state = 'ended';
    connections.remove(this);
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.onicecandidate = null;
      this.pc.close();
    }
    this.emit('ended', { reason, by, same: !!same, controller, via, established: this.established, cause });
  }
}
