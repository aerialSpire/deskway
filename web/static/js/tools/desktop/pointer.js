// The remote pointer: the mouse on the stage, the pointer's place and shape as the computer
// reports them, and the pointer drawn here (for fingers), so it never lags behind the video.
// With Pointer Lock (a mode of the session, for games and 3D programs), the mouse sends
// relative motion instead; Esc leaves it, as browsers require.
//
// Public surface: img, cursor {x, y} (0..1 on the remote screen), remote {shape, visible,
// active}, touchInput, locked, lockBtn, onShape(m), onPos(m), draw(), queueMove(), toNorm(e),
// wheel(e), button(index, down), click(index), resetMotion(), toggleLock(), syncCaps(), bind(),
// destroy(), MOVE_GAP_MS.
import { toast } from '../../ui/toast.js';
import { h } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { buzz, COARSE, HAS_MOUSE } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { moveTo, moveBy, reportIsStale } from '../../session/input-messages.js';
import { toolButton } from '../../ui/tool-button.js';

const DEFAULT_CURSOR = { url: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="28" viewBox="0 0 20 28"><path d="M1 1v22l6-6 4 9 3-1.5-4-8.5h8z" fill="#000" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>')}`, w: 20, h: 28, hx: 1, hy: 1 };
const BUTTONS = { 0: 0, 1: 1, 2: 2 };

// Pointer lock events are document-wide and carry no target stage.
let requesting;

// The shortest time between two moves sent. A move sooner than that waits out the rest of the
// gap and goes with any that follow it, so a 1000 Hz mouse costs at most 125 messages a second.
export const MOVE_GAP_MS = 8;

export class Pointer {
  constructor(s) {
    this.s = s;
    this.img = h('img', { class: 'rcursor', alt: '', hidden: true, 'aria-hidden': 'true' });
    this.cursor = { x: 0.5, y: 0.5 };
    this.remote = { shape: null, visible: false, active: false };
    // One increasing sequence for absolute and relative moves; pointer reports carry the last
    // one the computer applied.
    this.moveSeq = 0;
    this.lastReportSeq = 0;
    this.movePending = false;
    this.lastMoveAt = -Infinity;
    // The latest move sent, repeated reliably when the motion stops (settle).
    this.lastMove = null;
    this.settling = false;
    // Wheel motion not sent yet, in browser pixels; sent once a frame.
    this.wheelDelta = null;
    // This browser reports the mouse as it moves (pointerrawupdate), not once a frame.
    this.raw = false;
    this.skipMotion = false;
    // Relative motion not sent yet, in remote pixels.
    this.rel = { x: 0, y: 0 };
    this.locked = false;
    // Which pointer drives the screen now: a finger draws the remote pointer, a mouse does not.
    this.touchInput = false;
    this.lockBtn = toolButton({ icon: ICONS.pointerLock, label: 'tb.pointerLock', tip: 'tb.pointerLockLabel', hidden: true, 'aria-pressed': 'false', onclick: () => this.toggleLock() });
  }

  // Mouse on the stage; fingers and pens go to touch.
  bind(onPress) {
    const s = this.s;
    const stage = (s.desktopStage ?? s.stage);
    stage.addEventListener('pointerdown', (e) => {
      this.touchInput = e.pointerType === 'touch';
      if (e.pointerType === 'mouse') onPress();
      if (s.blocked) return;
      // Keep the local input method open when a tap sets the remote text cursor.
      if (!s.osk.imeShown) s.stage.focus({ preventScroll: true });
      s.keyboard.noteEvent(e);
      try { stage.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      if (e.pointerType === 'mouse') {
        if (!(e.button in BUTTONS)) return;
        if (!this.locked) this.cursor = this.toNorm(e);
        this.button(BUTTONS[e.button], true);
      } else {
        s.touch.down(e);
      }
      e.preventDefault();
    });
    // The mouse as it moves (Chromium), sooner than pointermove, which waits for the next frame.
    const mouseMoved = (e) => {
      if (this.locked) this.queueRelative(e);
      else {
        this.cursor = this.toNorm(e);
        this.queueMove();
      }
    };
    stage.addEventListener('pointerrawupdate', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.raw = true;
      mouseMoved(e);
    });
    stage.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        s.keyboard.noteEvent(e);
        // Pushing the mouse against the top edge reveals the toolbar.
        if (!this.locked && e.clientY - stage.getBoundingClientRect().top <= 2 && e.buttons === 0) s.toolbar.show();
        if (!this.raw) mouseMoved(e);
      } else {
        s.touch.move(e);
      }
    });
    stage.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse') {
        if (e.button in BUTTONS) {
          if (!this.locked) this.cursor = this.toNorm(e);
          this.button(BUTTONS[e.button], false);
        }
      } else {
        // A finger or pen gives the page user activation when lifted.
        if (e.target === stage || e.target === s.video.el) onPress();
        s.touch.up(e);
      }
    });
    stage.addEventListener('pointercancel', (e) => { if (e.pointerType !== 'mouse') s.touch.up(e, true); });
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel(e);
    }, { passive: false });
    this.onLockChange = () => this.syncLock();
    this.onLockError = () => {
      if (requesting === this && this.eventOnly) this.lockFailed();
    };
    document.addEventListener('pointerlockerror', this.onLockError);
    document.addEventListener('pointerlockchange', this.onLockChange);
  }

  onShape(m) {
    const canvas = document.createElement('canvas');
    canvas.width = m.w;
    canvas.height = m.h;
    const bytes = Uint8ClampedArray.from(atob(m.d), (c) => c.charCodeAt(0));
    if (bytes.length !== m.w * m.h * 4) return;
    canvas.getContext('2d').putImageData(new ImageData(bytes, m.w, m.h), 0, 0);
    const url = canvas.toDataURL();
    this.remote.shape = { url, w: m.w, h: m.h, hx: m.hx, hy: m.hy };
    this.remote.active = true;
    this.img.src = url;
    // With a mouse, the local pointer takes the remote shape and moves with no delay at all.
    (this.s.desktopStage ?? this.s.stage).style.cursor = `url(${url}) ${m.hx} ${m.hy}, default`;
    this.draw();
  }

  // Absolute moves already set the pointer's local position. During Pointer Lock, the computer
  // supplies the position, so its latest report is useful even with newer moves in flight.
  onPos(m) {
    this.remote.active = true;
    const requiredSeq = this.locked ? this.lastReportSeq : this.moveSeq;
    if (reportIsStale(m.s, requiredSeq, !this.locked && this.movePending)) return;
    this.lastReportSeq = m.s;
    this.remote.visible = !!m.v;
    if (m.v) this.cursor = { x: m.x, y: m.y };
    this.draw();
  }

  draw() {
    const img = this.img;
    const show = !this.s.blocked && (this.locked || COARSE || this.touchInput) && this.remote.active && this.remote.visible;
    img.hidden = !show;
    if (!show) return;
    const shape = this.remote.shape || DEFAULT_CURSOR;
    if (img.src !== shape.url) img.src = shape.url;
    const r = this.s.video.rect();
    const box = (this.s.desktopStage ?? this.s.stage).getBoundingClientRect();
    const vw = this.s.video.el.videoWidth || r.w;
    // Remote pixels per screen pixel, kept within reason so the pointer stays easy to see.
    const k = Math.min(1.25, Math.max(0.7, r.w / vw));
    img.style.width = `${shape.w * k}px`;
    img.style.height = `${shape.h * k}px`;
    const x = r.left - box.left + this.cursor.x * r.w - shape.hx * k;
    const y = r.top - box.top + this.cursor.y * r.h - shape.hy * k;
    img.style.transform = `translate(${x}px, ${y}px)`;
  }

  // Moves go on the unordered channel as they happen, numbered, at most one every MOVE_GAP_MS.
  queueMove() {
    // A finger moving the pointer shows it until the computer says otherwise.
    if (this.touchInput) this.remote.visible = true;
    this.draw();
    this.schedule();
  }

  // Motion under Pointer Lock, in remote pixels: the picture's scale, so the pointer there moves
  // as far as the mouse moves over the picture here.
  queueRelative(e) {
    if (this.s.blocked) return;
    // Chrome reports a large, bogus movement in the first event after the lock changes (the
    // distance to where the pointer was): it is left out.
    if (this.skipMotion) { this.skipMotion = false; return; }
    const r = this.s.video.rect();
    const k = (this.s.video.el.videoWidth || r.w) / (r.w || 1);
    this.rel.x += e.movementX * k;
    this.rel.y += e.movementY * k;
    this.schedule();
  }

  schedule() {
    if (this.movePending) return;
    const wait = this.lastMoveAt + MOVE_GAP_MS - performance.now();
    if (wait <= 0) { this.sendMove(); return; }
    this.movePending = true;
    setTimeout(() => this.sendMove(), wait);
  }

  sendMove() {
    this.movePending = false;
    if (this.s.blocked) return;
    this.lastMoveAt = performance.now();
    let m;
    if (this.locked) {
      const { x, y } = this.rel;
      this.rel = { x: 0, y: 0 };
      if (!x && !y) return;
      m = moveBy(x, y, this.moveSeq + 1);
    } else {
      m = moveTo(this.cursor.x, this.cursor.y, this.moveSeq + 1);
    }
    this.moveSeq = m.s;
    this.lastMove = m;
    this.s.sendMove(JSON.stringify(m));
    this.settle();
  }

  resetMotion() {
    this.rel = { x: 0, y: 0 };
    this.lastMove = null;
  }

  // No new move for a whole frame: the motion stopped. Its last move goes again on the reliable
  // channel, so a loss on the move channel never leaves the pointer (and its reports) behind;
  // the computer drops the copy if the first one arrived.
  settle() {
    if (this.settling) return;
    this.settling = true;
    let seen = null;
    const frame = () => {
      const m = this.lastMove;
      if (m && (m !== seen || this.movePending)) {
        seen = m;
        requestAnimationFrame(frame);
        return;
      }
      this.settling = false;
      if (m) this.s.send(m);
    };
    requestAnimationFrame(frame);
  }

  // The wheel's motion goes on the reliable channel, summed over a frame: a touchpad reports
  // many small steps a frame, and the computer keeps the remainders.
  wheel(e) {
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
    if (!this.wheelDelta) {
      this.wheelDelta = { dx: 0, dy: 0 };
      requestAnimationFrame(() => this.sendWheel());
    }
    this.wheelDelta.dx += e.deltaX * unit;
    this.wheelDelta.dy += e.deltaY * unit;
  }

  sendWheel() {
    const d = this.wheelDelta;
    this.wheelDelta = null;
    if (d && (d.dx || d.dy)) this.s.send({ t: Control.WHEEL, dx: d.dx, dy: d.dy });
  }

  // ---- Pointer Lock ----

  // Offered when the computer takes relative moves, this browser can lock the pointer, and a
  // mouse or touchpad is attached (a capability, not a kind of device: a phone with a mouse
  // plugged in gets it too). Re-checked when a mouse comes or goes.
  syncCaps() {
    this.lockBtn.hidden = !(this.s.hasCap(CAPS.INPUT) && 'requestPointerLock' in Element.prototype && HAS_MOUSE());
    if (!this.mouseWatch) {
      this.mouseWatch = matchMedia('(any-pointer: fine)');
      this.onMouseChange = () => this.syncCaps();
      this.mouseWatch.addEventListener('change', this.onMouseChange);
    }
  }

  // Must run inside a click, which browsers require.
  async toggleLock() {
    const stage = (this.s.desktopStage ?? this.s.stage);
    if (this.locked) { document.exitPointerLock(); return; }
    if (requesting) return;
    requesting = this;
    // Older browsers signal completion only by event. Promise APIs can also
    // dispatch the event, so let the promise alone decide whether to retry.
    for (const raw of [true, false]) {
      this.eventOnly = false;
      try {
        const result = raw ? stage.requestPointerLock({ unadjustedMovement: true }) : stage.requestPointerLock();
        if (!result) { this.eventOnly = true; return; }
        await result;
        return;
      } catch {
        if (requesting !== this) return;
        if (!raw) this.lockFailed();
      }
    }
  }

  lockFailed() {
    requesting = undefined;
    toast(t('tb.pointerFailed'));
  }

  syncLock() {
    const locked = document.pointerLockElement === (this.s.desktopStage ?? this.s.stage);
    if (locked === this.locked) return;
    this.locked = locked;
    this.rel = { x: 0, y: 0 };
    this.skipMotion = true;
    this.lockBtn.setAttribute('aria-pressed', String(locked));
    if (locked && requesting === this) requesting = undefined;
    if (locked) {
      toast(t('session.pointerLocked'), 3000);
      this.s.toolbar.hide();
    }
    this.draw();
  }

  // A point on the page as a place on the remote screen.
  toNorm(e) {
    const r = this.s.video.rect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.w)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.h)),
    };
  }

  button(index, down) {
    // Wheel motion before the press reaches the computer before it.
    this.sendWheel();
    this.s.send({ t: Control.BUTTON, b: index, d: down, x: this.cursor.x, y: this.cursor.y });
  }

  click(index) {
    this.button(index, true);
    this.button(index, false);
    buzz(index === 2 ? 15 : 6);
  }

  destroy() {
    if (this.locked) document.exitPointerLock();
    if (requesting === this) requesting = undefined;
    document.removeEventListener('pointerlockerror', this.onLockError);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    if (this.mouseWatch) this.mouseWatch.removeEventListener('change', this.onMouseChange);
  }
}
