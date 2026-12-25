// The remote screen's picture: the video, where it sits on the stage (letterboxed, zoomed), the
// size it is shown at (the `view` the host encodes for), and the computer's display going away
// and coming back.
//
// Public surface: el, note, show(stream), rect(), zoom, setZoom(scale, cx, cy, panX, panY),
// refit(), zoomEnded(), laidOut(), constraints(), startView(), sendView(), VIEW_SETTLE_MS, statsMode, pictureButton(), captureState (null | 'no-display' |
// 'recovering'), onCapture(status), reset().
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { Control } from '../../core/proto.js';
import { decodeLimit, viewport, viewMessage, watchPixelRatio } from '../../session/constraints.js';
import { picture, setPicture } from '../../core/picture.js';
import { pictureArea } from '../../session/ime-viewport.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';
import { waitingCard } from '../../ui/waiting.js';

// How long the stage keeps one size before the host hears it. A window being dragged, or a
// keyboard sliding in, resizes the stage on every frame, and each size the host hears costs it
// a new encoder and a keyframe; the zoom is refitted at once all the same.
export const VIEW_SETTLE_MS = 200;
// How long opening waits for the stage to get its size.
const LAYOUT_WAIT_MS = 500;

export class Video {
  constructor(s) {
    this.s = s;
    this.el = h('video', { autoplay: true, playsinline: true, muted: true });
    this.el.muted = true;
    this.held = h('canvas', { class: 'held-video', hidden: true, 'aria-hidden': 'true' });
    this.note = h('div', { class: 'capture-note', hidden: true, role: 'status' });
    // Until the first frame, the picture's place says it is coming; a frame shown once stays, dimmed, while the link
    // comes back.
    this.wait = waitingCard(undefined, { over: true });
    this.zoom = { s: 1, x: 0, y: 0 };
    // The stage and picture sizes the zoom was last set against.
    this.fitted = null;
    this.captureState = null;
    this.recovery = null;
    // What this browser decodes smoothly: asked once per session.
    this.limit = decodeLimit(navigator.mediaCapabilities).catch(() => null);
    this.lastView = null;
    this.viewTimer = null;
    this.resizes = null;
    const available = () => { if (this.s.connected) this.held.hidden = true; this.framed(); };
    this.el.onplaying = available;
    this.el.onloadeddata = available;
    this.el.addEventListener('emptied', () => this.framed());
    this.el.addEventListener('resize', () => { this.framed(); this.refit(); });
  }

  framed() { this.wait.hidden = this.el.videoWidth > 0; }

  show(stream) {
    this.el.srcObject = stream;
    this.el.play().catch(() => {});
  }

  hold() {
    if (this.s.connected || !this.held.hidden || !this.el.videoWidth || !this.el.videoHeight) return;
    this.held.width = this.el.videoWidth;
    this.held.height = this.el.videoHeight;
    this.held.getContext('2d').drawImage(this.el, 0, 0);
    this.held.hidden = false;
    this.held.style.cssText = this.el.style.cssText;
  }

  resume() {
    const stream = this.el.srcObject;
    this.el.requestVideoFrameCallback?.(() => {
      if (this.s.connected && this.el.srcObject === stream) this.held.hidden = true;
    });
  }

  get statsMode() { return !this.captureState && this.el.videoWidth > 0 ? picture() : null; }

  beginIme() {
    const box = (this.s.desktopStage ?? this.s.stage).getBoundingClientRect();
    const image = this.rect();
    const { width, height } = box;
    this.imeView = {
      width, height,
      bottom: Math.min(height, Math.max(0, image.top + image.h - box.top)),
      zoom: this.zoom,
      fitted: { w: width, h: height, ...this.fit(width, height) },
    };
  }

  placeIme(view, stripTop) {
    if (!this.imeView) this.beginIme();
    const { width, height } = this.imeView;
    const box = this.s.stage.getBoundingClientRect();
    const x = Math.max(view.x, box.left);
    const y = Math.max(view.y, box.top);
    const w = Math.max(0, Math.min(view.x + view.w, box.right) - x);
    const area = pictureArea({ x, y, w }, stripTop, height);
    const stage = (this.s.desktopStage ?? this.s.stage);
    this.imeActive = true;
    stage.style.setProperty('--ime-left', `${area.x}px`);
    stage.style.setProperty('--ime-top', `${area.y}px`);
    stage.style.setProperty('--ime-width', `${area.w}px`);
    stage.style.setProperty('--ime-height', `${area.h}px`);
    stage.style.setProperty('--ime-picture-width', `${width}px`);
    stage.style.setProperty('--ime-picture-height', `${height}px`);
    stage.classList.add('ime-stage');
    this.paint();
  }

  endIme(waitingForGeometry) {
    // A focused textarea can outlive the system keyboard. Keep the saved view while
    // waiting to place it for the first time, and restore it as soon as clipping ends.
    if (waitingForGeometry && !this.imeActive) return;
    const saved = this.imeView;
    this.imeView = null;
    if (!this.imeActive) return;
    this.imeActive = false;
    (this.s.desktopStage ?? this.s.stage).classList.remove('ime-stage');
    this.zoom = saved.zoom;
    this.fitted = saved.fitted;
    this.refit();
    this.sendView();
  }

  // The stage clips the picture. During input the drawing frame keeps its previous size
  // and moves so the last visible row of the picture just meets the keyboard bar.
  frame(box = (this.s.desktopStage ?? this.s.stage).getBoundingClientRect()) {
    if (!this.imeActive) return box;
    const { width, height, bottom } = this.imeView;
    return { left: box.left + (box.width - width) / 2, top: box.bottom - bottom, width, height };
  }

  // The on-screen video rectangle, taking letterboxing and zoom into account.
  rect(box = this.frame()) {
    const { vw, vh, fit } = this.fit(box.width, box.height);
    const w = vw * fit * this.zoom.s;
    const hh = vh * fit * this.zoom.s;
    const left = box.left + (box.width - vw * fit) / 2 * this.zoom.s + this.zoom.x;
    const top = box.top + (box.height - vh * fit) / 2 * this.zoom.s + this.zoom.y;
    return { left, top, w, h: hh };
  }

  // Zooms to `scale` around (cx, cy) on the page, moved by (panX, panY), never past an edge.
  setZoom(scale, cx, cy, panX, panY) {
    const stage = (this.s.desktopStage ?? this.s.stage).getBoundingClientRect();
    const box = this.frame(stage);
    const px = cx - box.left;
    const py = cy - box.top;
    const k = scale / this.zoom.s;
    let x = px - (px - this.zoom.x) * k + panX;
    let y = py - (py - this.zoom.y) * k + panY;
    x = Math.min(0, Math.max(box.width * (1 - scale), x));
    const fit = this.fit(box.width, box.height);
    if (this.imeActive) {
      const pictureHeight = fit.vh * fit.fit;
      const min = stage.bottom - box.top - (box.height + pictureHeight) / 2 * scale;
      const max = stage.top - box.top - (box.height - pictureHeight) / 2 * scale;
      y = Math.max(min, Math.min(max, y));
    } else {
      y = Math.min(0, Math.max(box.height * (1 - scale), y));
    }
    this.zoom = { s: scale, x, y };
    this.fitted = { w: box.width, h: box.height, ...fit };
    this.paint(stage, box);
    this.s.pointer.draw();
  }

  paint(stage = (this.s.desktopStage ?? this.s.stage).getBoundingClientRect(), frame = this.frame(stage)) {
    const { s, x, y } = this.zoom;
    const dx = frame.left - stage.left + x;
    const dy = frame.top - stage.top + y;
    const transform = s !== 1 || dx || dy ? `translate(${dx}px, ${dy}px) scale(${s})` : '';
    this.el.style.transform = transform;
    const image = this.rect(frame);
    this.s.marks.place({ left: image.left - stage.left, top: image.top - stage.top, width: image.w, height: image.h });
  }

  // The picture's size and its letterboxed scale on a stage of w x h.
  fit(w, h) {
    const vw = this.el.videoWidth || w;
    const vh = this.el.videoHeight || h;
    return { vw, vh, fit: Math.min(w / vw, h / vh) };
  }

  // The stage or the picture changed size (keyboard, toolbar, rotation, full screen, a new
  // resolution): what was in the middle of the stage stays in the middle, as far as the edges
  // allow. Unzoomed, the picture simply sits centred.
  refit() {
    const surface = (this.s.desktopStage ?? this.s.stage).getBoundingClientRect();
    if (!surface.width || !surface.height) return;
    const box = this.frame(surface);
    const { s, x, y } = this.zoom;
    const was = this.fitted;
    if (was && s > 1) {
      // The middle as a point of the picture (0..1), then the pan that puts it in the new middle.
      const u = ((was.w / 2 - x) / s - (was.w - was.vw * was.fit) / 2) / (was.vw * was.fit);
      const v = ((was.h / 2 - y) / s - (was.h - was.vh * was.fit) / 2) / (was.vh * was.fit);
      const now = this.fit(box.width, box.height);
      this.zoom = {
        s,
        x: box.width / 2 - s * ((box.width - now.vw * now.fit) / 2 + u * now.vw * now.fit),
        y: box.height / 2 - s * ((box.height - now.vh * now.fit) / 2 + v * now.vh * now.fit),
      };
    }
    this.setZoom(s, 0, 0, 0, 0);
  }

  // A zoom has come to rest (the pinch's fingers lifted, or a zoom set in one step): the host
  // hears the new view once, not at every step of the gesture.
  zoomEnded() {
    this.sendView();
  }

  // The connection is up: the host hears the view now, once the stage has kept a new size for
  // VIEW_SETTLE_MS (window, rotation, full screen, the keyboard), when the device pixel ratio
  // changes (another monitor), and when a zoom ends. A stage that changed size refits the zoom at
  // once.
  startView() {
    this.lastView = null;
    if (!this.resizes) {
      this.resizes = new ResizeObserver(() => {
        if (!this.imeActive) this.refit();
        this.settleView();
      });
      this.resizes.observe((this.s.desktopStage ?? this.s.stage));
      this.unwatchPixelRatio = watchPixelRatio(window, () => this.sendView());
    }
    this.sendView();
  }

  // The stage has a size. Opened together with its page it has none yet, and a device asked for a
  // picture of no size starts one encoder for its whole screen and another as soon as it hears the size.
  // Behind a notice it gets none until the desktop is open, so the wait ends by itself.
  laidOut() {
    const stage = this.s.desktopStage ?? this.s.stage;
    const { width, height } = stage.getBoundingClientRect();
    if (width && height) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        sizes.disconnect();
        resolve();
      };
      const sizes = new ResizeObserver(([{ contentRect }]) => { if (contentRect.width && contentRect.height) done(); });
      const timer = setTimeout(done, LAYOUT_WAIT_MS);
      sizes.observe(stage);
    });
  }

  // The viewer's constraints now: the stage in device pixels times the zoom, and what this
  // browser decodes smoothly. Sent with the offer, then as `view` on the control channel. None
  // while the stage has no area: the computer keeps the last ones.
  async constraints() {
    const limit = await this.limit;
    const vp = viewport(this.frame(), window.devicePixelRatio, this.zoom.s);
    return vp && viewMessage(vp, limit, picture() === 'sharp');
  }

  // Sharp / Smooth in the toolbar: switches this browser's picture at once (the host hears a new
  // view), and saves the same setting as the Picture menu in Preferences.
  pictureButton() {
    const label = () => {
      const now = picture();
      this.pictureBtn.replaceChildren(svg(ICONS[now]));
      nameTool(this.pictureBtn, () => t('tb.pictureLabel', { mode: t(`picture.${now}`) }), `picture.${now}`);
    };
    this.pictureBtn = toolButton({ icon: ICONS.sharp, onclick: () => {
      setPicture(picture() === 'sharp' ? 'smooth' : 'sharp');
      label();
      this.sendView();
    } });
    label();
    return this.pictureBtn;
  }

  // The view is sent once the stage stops changing size.
  settleView() {
    clearTimeout(this.viewTimer);
    this.viewTimer = setTimeout(() => this.sendView(), VIEW_SETTLE_MS);
  }

  async sendView() {
    clearTimeout(this.viewTimer);
    this.viewTimer = null;
    if (!this.resizes || !this.s.connected) return;
    const m = await this.constraints();
    const key = JSON.stringify(m);
    if (!m || !this.resizes || key === this.lastView) return;
    if (this.s.send(m)) this.lastView = key;
  }

  // The computer has no display to capture ('no-display'), or has one again ('ready'). Input
  // stops meanwhile, and starts again with the first new frame actually presented.
  onCapture(status) {
    const s = this.s;
    if (status === 'no-display') {
      s.releaseAll();
      s.touch.reset();
      this.recovery = null;
      this.captureState = 'no-display';
      this.note.textContent = t('session.noDisplay');
      this.note.hidden = false;
      s.updateRemoteControls();
      return;
    }
    if (status !== 'ready' || this.captureState !== 'no-display' || s.closed) return;
    this.captureState = 'recovering';
    this.note.textContent = t('session.displayBack');
    const recovery = this.recovery = {};
    // The first new frame may have been presented before this message: the keyframe asked for
    // here is presented after it, and that is the frame waited for.
    this.el.requestVideoFrameCallback(() => {
      if (s.closed || this.recovery !== recovery) return;
      this.finishRecovery();
    });
    s.send({ t: Control.CAPTURE_KEYFRAME });
  }

  finishRecovery() {
    this.s.releaseAll();
    this.recovery = null;
    this.captureState = null;
    this.note.hidden = true;
    this.s.updateRemoteControls();
  }

  // The session ended: no more watching the stage, and no picture held.
  reset() {
    this.resizes?.disconnect();
    this.resizes = null;
    this.unwatchPixelRatio?.();
    this.unwatchPixelRatio = null;
    clearTimeout(this.viewTimer);
    this.viewTimer = null;
    this.lastView = null;
    this.recovery = null;
    if (this.captureState) this.el.srcObject = null;
    this.captureState = null;
    this.note.hidden = true;
  }
}
