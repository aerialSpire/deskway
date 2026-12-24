// Fingers sent as they are to a device whose screen takes them (CAPS.TOUCH), so its own gestures work: pinch,
// two-finger scroll, edge swipes. Each message names every finger that is down, so moves waiting for the next frame
// go as one and none is lost.
import { Control } from '../../core/proto.js';

const MAX_FINGERS = 10;

export class Fingers {
  // `place(e)`: where an event is on the picture, 0..1 each way.
  constructor({ send, place }) {
    this.send = send;
    this.place = place;
    this.down = new Map();
    this.frame = null;
  }

  get active() { return this.down.size > 0; }

  press(e) {
    if (this.down.size >= MAX_FINGERS) return;
    const used = new Set([...this.down.values()].map(({ i }) => i));
    let i = 0;
    while (used.has(i)) i++;
    this.down.set(e.pointerId, { i, ...this.place(e) });
    this.flush();
  }

  move(e) {
    const finger = this.down.get(e.pointerId);
    if (!finger) return;
    Object.assign(finger, this.place(e));
    this.frame ??= requestAnimationFrame(() => this.flush());
  }

  lift(e) {
    if (!this.down.has(e.pointerId)) return;
    // Where it was lifted, before it goes.
    if (this.frame !== null) this.flush();
    this.down.delete(e.pointerId);
    this.flush();
  }

  reset() {
    if (!this.active) return;
    this.down.clear();
    this.flush();
  }

  flush() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.send({ t: Control.TOUCH, points: [...this.down.values()].map(({ i, x, y }) => ({ i, x, y })) });
  }
}
