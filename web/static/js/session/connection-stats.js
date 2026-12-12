// WebRTC readings for the current ICE path, and what the computer last said about sending
// (send-rate: it speaks when that changes, so its last word holds for the whole session). The
// sampler follows the session; statistics never decide whether it is connected. Windows use
// counters from the same inbound video stream.
import { TIMING } from './workspace-state.js';

function selectedPath(report, transportId) {
  const transport = report.get(transportId);
  const selected = report.get(transport?.selectedCandidatePairId);
  if (selected) return { pair: selected, transport };
  let nominated;
  for (const stat of report.values()) {
    if (stat.type === 'transport' && stat.selectedCandidatePairId) {
      const pair = report.get(stat.selectedCandidatePairId);
      if (pair) return { pair, transport: stat };
    }
    if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded') nominated = stat;
  }
  return { pair: nominated };
}

export function describePath(pair, local, remote) {
  if (!pair) return { route: 'connected' };
  const localType = local?.candidateType;
  const remoteType = remote?.candidateType;
  const browser = localType === 'relay' ? local : null;
  const computer = remoteType === 'relay' ? remote : null;
  if (browser || computer) {
    const browserRelay = browser?.url?.match(/^turns?:([^?]+)/)?.[1];
    const relayProtocol = browser?.relayProtocol;
    const computerRelay = computer?.address;
    return {
      route: 'relay',
      ...(computerRelay && { computerRelay }),
      ...(browserRelay && { browserRelay }),
      ...(relayProtocol && { relayProtocol }),
    };
  }
  if (!localType || !remoteType) return { route: 'connected' };
  return { route: 'direct', sameNetwork: localType === 'host' && remoteType === 'host' };
}

const valid = (value) => Number.isFinite(value) && value >= 0;
const delta = (first, last) => valid(first) && valid(last) && last >= first ? last - first : null;

function median(values) {
  if (!values.length) return null;
  const ordered = values.sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return (ordered[middle] + ordered[Math.floor((ordered.length - 1) / 2)]) / 2;
}

function readings(samples, generation) {
  const rtt = median(samples.map((s) => s.rtt).filter(valid));
  const video = samples.filter((s) => s.video && s.generation === generation);
  if (video.length < 2) return { rtt };
  const a = video[0];
  const b = video.at(-1);
  const seconds = (b.video.timestamp - a.video.timestamp) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return { rtt };
  const received = delta(a.video.packetsReceived, b.video.packetsReceived);
  // Late packets can bring the cumulative lost counter down, including below zero.
  const lost = Number.isFinite(a.video.packetsLost) && Number.isFinite(b.video.packetsLost)
    ? Math.max(0, b.video.packetsLost - a.video.packetsLost) : null;
  const frames = delta(a.video.framesDecoded, b.video.framesDecoded);
  const bytes = delta(a.video.bytesReceived, b.video.bytesReceived);
  return {
    rtt,
    jitter: median(video.map((s) => s.video.jitter * 1000).filter(valid)),
    loss: received !== null && lost !== null && received + lost > 0 ? lost / (received + lost) : null,
    fps: frames === null ? null : frames / seconds,
    bitrate: bytes === null ? null : bytes * 8 / seconds,
    estimate: median(video.map((s) => s.sending?.estimate).filter(valid)),
  };
}

export class ConnectionHistory {
  constructor() {
    this.samples = [];
    this.pairId = null;
    this.generation = 0;
  }

  get received() {
    const [before, last] = this.samples.slice(-2);
    if (!before?.video || !last?.video || before.generation !== last.generation) return;
    const bytes = delta(before.video.bytesReceived, last.video.bytesReceived);
    const seconds = (last.video.timestamp - before.video.timestamp) / 1000;
    if (bytes !== null && seconds > 0) return bytes * 8 / seconds;
  }

  // `sending`: the computer's last send-rate message, if any.
  update(report, now, mode = null, sending = null) {
    const streams = [...report.values()].filter((s) => s.type === 'inbound-rtp' && s.kind === 'video');
    const incoming = streams.reduce((best, s) => !best || (s.lastPacketReceivedTimestamp ?? 0) > (best.lastPacketReceivedTimestamp ?? 0) ? s : best, null);
    const { pair, transport } = selectedPath(report, incoming?.transportId);
    this.transport = { pair: pair?.id, counters: [pair?.packetsReceived, pair?.responsesReceived, transport?.packetsReceived] };
    const path = describePath(pair, report.get(pair?.localCandidateId), report.get(pair?.remoteCandidateId));
    if (!pair) {
      this.samples = [];
      this.pairId = null;
      return { path, current: {}, previous: {}, mode };
    }
    const latest = this.samples.at(-1);
    if (pair.id !== this.pairId || (latest && now - latest.at > TIMING.window)) this.samples = [];
    this.pairId = pair.id;

    const video = mode && incoming?.framesDecoded > 0 ? incoming : null;
    const last = this.samples.at(-1);
    if (last?.video?.id !== video?.id || last?.mode !== mode || video?.framesDecoded < last?.video?.framesDecoded) {
      this.generation++;
    }
    this.samples.push({ at: now, rtt: valid(pair.currentRoundTripTime) ? pair.currentRoundTripTime * 1000 : null, video, sending: video ? sending : null, mode, generation: this.generation });

    const split = now - TIMING.window;
    const start = split - TIMING.window;
    // Retain one older sample to tell when a complete comparison window is available.
    while (this.samples.length > 1 && this.samples[1].at <= start) this.samples.shift();
    const generation = video ? this.generation : null;
    const current = readings(this.samples.filter((s) => s.at >= split), generation);
    const oldest = this.samples[0];
    const previous = oldest.at <= start
      ? readings(this.samples.filter((s) => s.at >= start && s.at <= split), oldest.generation === generation ? generation : null)
      : {};
    return { path, current, previous, mode, ...(video && sending && { sending: sending.state }) };
  }
}

export class ConnectionStats {
  constructor(getMode, publish, timers = { now: Date.now, set: setTimeout, clear: clearTimeout }) {
    this.timers = timers;
    this.getMode = getMode;
    this.publish = publish;
    this.watch = null;
    // The computer's last send-rate message and the connection it came over: it holds across
    // an ICE restart on that connection, not into a new one (another session on the computer).
    this.sending = null;
    this.pc = null;
  }

  start(pc) {
    if (!pc || pc === this.watch?.pc) return;
    this.stop();
    if (pc !== this.pc) {
      this.sending = null;
      this.history = new ConnectionHistory();
    }
    this.pc = pc;
    const watch = { pc, history: this.history, timer: null };
    this.watch = watch;
    this.sample(watch);
  }

  async sample(watch) {
    const started = this.timers.now();
    let report;
    try { report = await watch.pc.getStats(); } catch { report = new Map(); }
    // An outstanding getStats call may finish after a disconnect or ICE recovery.
    if (watch !== this.watch) return;
    const now = this.timers.now();
    const sample = watch.history.update(report, now, this.getMode(), this.sending);
    this.publish(sample, { now, started, received: watch.history.received, transport: watch.history.transport,
      estimate: this.sending?.estimate, unmet: sample.sending === 'congested' });
    if (watch === this.watch) {
      const check = watch.check;
      watch.check = undefined;
      this.schedule(watch, check === undefined ? TIMING.sample : Math.max(0, check - now));
    }
  }

  schedule(watch, delay = TIMING.sample) {
    this.timers.clear(watch.timer);
    watch.timer = this.timers.set(() => {
      watch.timer = null;
      void this.sample(watch);
    }, delay);
  }

  checkAfter(delay) {
    const watch = this.watch;
    if (!watch) return;
    if (watch.timer != null) this.schedule(watch, delay);
    else watch.check = this.timers.now() + delay;
  }

  report({ state, estimate }) {
    this.sending = { state, estimate };
  }

  stop() {
    this.timers.clear(this.watch?.timer);
    this.watch = null;
  }
}
