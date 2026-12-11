const INPUT_MS = 3_000;
const RATE_MS = 10_000;
const REPROBE_MS = 5_000;
const COOLDOWN_MS = 30_000;

export class StallWatch {
  constructor() {
    this.inputs = new Map();
    this.best = 0;
  }

  // A pending input supplies its own acknowledgement counter, so new input cannot hide a stall.
  update({ now, active, hidden, desktop, inputs = [], received, estimate, unmet }) {
    if (Number.isFinite(received)) this.best = Math.max(this.best, received);
    if (!active || hidden) {
      this.clear();
      return;
    }
    const pending = new Map();
    for (const { id, progress } of inputs) {
      const before = this.inputs.get(id);
      pending.set(id, before?.progress === progress ? before : { progress, since: now });
    }
    this.inputs = pending;
    const inputStalled = [...pending.values()].some(({ since }) => now - since >= INPUT_MS);
    const low = this.best > 0 && unmet && Number.isFinite(received) && Number.isFinite(estimate)
      && received < this.best / 10 && estimate < this.best / 10;
    this.lowSince = low ? this.lowSince ?? now : undefined;
    const rateStalled = low && now - this.lowSince >= RATE_MS;
    if (!inputStalled && !rateStalled) {
      this.reprobed = this.restarted = undefined;
      return;
    }
    if (this.restarted !== undefined) {
      if (now - this.restarted < COOLDOWN_MS) return;
      this.restarted = this.reprobed = undefined;
    }
    if (desktop && this.reprobed === undefined) {
      this.reprobed = now;
      return 'reprobe';
    }
    // Data-only links wait through the same observation period without a video probe.
    this.reprobed ??= now;
    if (now - this.reprobed < REPROBE_MS) return;
    this.restarted = now;
    return 'restart';
  }

  clear() {
    this.inputs.clear();
    this.lowSince = this.reprobed = this.restarted = undefined;
  }
}
