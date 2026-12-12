// A path can stay connected while almost nothing gets through. This says when to measure the speed again
// and when to look for another path.
import { TIMING } from './workspace-state.js';

export class StallWatch {
  constructor() {
    this.inputs = new Map();
    this.best = 0;
  }

  // A pending input supplies its own acknowledgement counter, so new input cannot hide a stall.
  update({ now, desktop, inputs = [], received, estimate, unmet }) {
    if (Number.isFinite(received)) this.best = Math.max(this.best, received);
    const pending = new Map();
    for (const { id, progress } of inputs) {
      const before = this.inputs.get(id);
      pending.set(id, before?.progress === progress ? before : { progress, since: now });
    }
    this.inputs = pending;
    const inputStalled = [...pending.values()].some(({ since }) => now - since >= TIMING.stallInput);
    const low = this.best > 0 && unmet && Number.isFinite(received) && Number.isFinite(estimate)
      && received < this.best / 10 && estimate < this.best / 10;
    this.lowSince = low ? this.lowSince ?? now : undefined;
    const rateStalled = low && now - this.lowSince >= TIMING.stallRate;
    if (!inputStalled && !rateStalled) {
      this.reprobed = this.restarted = undefined;
      return;
    }
    if (this.restarted !== undefined) {
      if (now - this.restarted < TIMING.stallPause) return;
      this.restarted = this.reprobed = undefined;
    }
    if (desktop && this.reprobed === undefined) {
      this.reprobed = now;
      return 'reprobe';
    }
    // Data-only links wait through the same observation period without a video probe.
    this.reprobed ??= now;
    if (now - this.reprobed < TIMING.stallProbe) return;
    this.restarted = now;
    return 'restart';
  }

  clear() {
    this.inputs.clear();
    this.lowSince = this.reprobed = this.restarted = undefined;
  }
}
