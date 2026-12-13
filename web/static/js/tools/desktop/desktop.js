// The picture and its controls, fitted into the browser session.
import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control, Move } from '../../core/proto.js';
import { Video } from './video.js';
import { Sound } from './audio.js';
import { Pointer } from './pointer.js';
import { Touch } from './touch.js';
import { MousePad } from './mouse-pad.js';
import { Transfers } from '../../ui/input/transfer.js';
import { Clipboard } from './clipboard.js';
import { Displays } from './displays.js';
import { Pip } from './pip.js';
import { noteCard } from '../../ui/progress.js';
import { whyText } from '../../models/transfer-text.js';

const BLOCKABLE = new Set([Control.MOVE, Control.MOVE_BY, Control.BUTTON, Control.KEY, Control.CHAR, Control.WHEEL, Control.TEXT]);
const INPUT = new Set([...BLOCKABLE, Control.SYNC]);
const ACTIVE_ONLY = new Set([...INPUT, Control.DISPLAY, Control.VIEW, Control.CLIP_SHARE, Control.CLIPBOARD, Control.CLIPBOARD_REQUEST]);
const CLIPBOARD = new Set([Control.CLIP_SHARE, Control.CLIPBOARD, Control.CLIPBOARD_REQUEST, Control.CLIPBOARD_DATA, Control.CLIPBOARD_ERROR]);

export class Desktop {
  constructor(s) {
    this.s = s;
    s.video = new Video(s);
    this.sound = new Sound(s);
    s.pointer = new Pointer(s);
    s.displays = new Displays(s);
    s.touch = new Touch(s);
    s.mousePad = new MousePad(s);
    s.transfer = new Transfers(s);
    s.clip = new Clipboard(s);
    s.pip = new Pip(s.video.el);
    this.lockNote = noteCard('warn', t('session.locked'));
    this.lockNote.hidden = true;
    s.stack.append(this.lockNote);
    (s.desktopStage ?? s.stage).prepend(s.video.el, s.video.held, this.sound.el, s.pointer.img, s.video.note, s.video.wait);
    (s.desktopStage ?? s.stage).setAttribute('data-drop', t('session.drop'));
    this.buttons = { screen: s.displays.button, touch: s.touch.modeBtn, mouse: s.mousePad.button,
      keyboard: s.osk.button, pointer: s.pointer.lockBtn, clipboard: s.clip.ui.button, sound: this.sound.button };
    this.picture = s.video.pictureButton();
  }

  bind() {
    const s = this.s;
    s.toolbar.addPanel('displays', s.displays.button, () => s.displays.buildPanel());
    s.toolbar.addPanel('clip', s.clip.ui.button, () => s.clip.ui.buildPanel());
    s.pointer.bind(() => this.sound.resume());
    s.transfer.bindDrop();
    s.touch.syncMode();
    s.pointer.syncCaps();
    s.clip.ui.syncButton();
  }

  async view() {
    const { t: _view, ...view } = (await this.s.video.constraints()) || { w: 0, h: 0, maxW: 0, maxH: 0, fps: 0 };
    return view;
  }

  get statsMode() { return this.s.video.statsMode; }
  get controlsReady() { return this.s.link?.deskState === 'open'; }
  get blocked() { return !this.controlsReady || !this.s.hasCap(CAPS.INPUT) || !!this.s.video.captureState; }
  get busy() { return this.s.transfer.busy(); }

  keyboardSink() {
    const s = this.s;
    return {
      send: (m) => s.send(m),
      get maxMessageSize() { return s.connection?.pc?.sctp?.maxMessageSize; },
      get acceptsModifiedText() { return s.hasCap(CAPS.INPUT); },
      compositionKey: (ch) => ch.toLowerCase(),
    };
  }

  canSend(e) {
    const s = this.s;
    return this.controlsReady && (!ACTIVE_ONLY.has(e.t) || s.connected)
      && (!BLOCKABLE.has(e.t) || !s.video.captureState)
      && (!INPUT.has(e.t) || s.hasCap(CAPS.INPUT));
  }

  useChannels({ move, file }) {
    const s = this.s;
    s.moveChannel = move;
    file.binaryType = 'arraybuffer';
    file.bufferedAmountLowThreshold = 256 * 1024;
    file.onmessage = (e) => s.transfer.onMessage(e.data);
    file.onopen = () => { s.transfer.pump(); s.updateRemoteControls(); };
    file.onclose = () => s.updateRemoteControls();
    s.transfer.attach(file);
    move.onmessage = (e) => s.onHostMessage(e.data);
  }

  track(e) {
    if (e.track.kind === 'audio') this.sound.track(e.track);
    else this.s.video.show(new MediaStream([e.track]));
  }

  active() {
    const s = this.s;
    s.video.resume();
    s.video.sendView();
    s.displays.restore();
    s.clip.check();
    this.sound.sync();
  }

  // The same page connects again as a new session: the computer starts its sound and its
  // clipboard generations afresh, so nothing of the old session's is kept here.
  reconnect() {
    this.sound.reset();
    this.s.clip.forget();
  }

  recover() {
    const s = this.s;
    s.touch.reset();
    s.mousePad.release();
    s.pointer.resetMotion();
    s.pointer.draw();
    s.video.hold();
    if (!s.connected && document.pointerLockElement) document.exitPointerLock?.();
    (s.desktopStage ?? s.stage).classList.remove('dropping');
  }

  message(m) {
    const s = this.s;
    if (m.t === Move.CURSOR_POS) { if (s.connected) s.pointer.onPos(m); }
    else if (m.t === Control.CURSOR_SHAPE) { if (s.connected) s.pointer.onShape(m); }
    else if (m.t === Control.DISPLAYS) s.displays.onDisplays(m);
    else if (m.t === Control.CAPTURE) s.video.onCapture(m.v);
    else if (CLIPBOARD.has(m.t)) s.clip.onHostMessage(m);
    else if (m.t === Control.DESK) this.lockNote.hidden = m.v === 'default';
    else if (m.t === Control.LAYOUT) s.osk.setLayout(m);
  }

  applyCaps(first) {
    const s = this.s;
    const input = s.hasCap(CAPS.INPUT);
    for (const b of [s.osk.button, s.touch.modeBtn, s.mousePad.button]) {
      if (b) b.hidden = !input;
    }
    s.displays.syncButton();
    s.pointer.syncCaps();
    s.clip.ui.button.hidden = !s.hasCap(CAPS.DESK) && !s.hasCap(CAPS.INPUT);
    s.clip.ui.drawNote();
    s.transfer.syncInput();
    this.sound.sync();
    if (!first) return;
    s.keyboard.needSync();
    s.video.startView();
  }

  updateControls(ready) {
    const s = this.s;
    s.mousePad.el?.toggleAttribute('inert', !ready);
    s.pointer.draw();
  }

  get keyboardInput() { return this; }
  get keyboardSurface() { return this.s.hasCap(CAPS.INPUT) ? this.s.desktopStage : null; }
  get composeContext() { if (this.s.connected && !this.blocked) return 'desktop'; }
  get composeActions() {
    return [{ label: 'kb.composeInsert', primary: true, send: (text) => this.sendText(text) }];
  }
  get imagesSupported() { return this.s.hasCap(CAPS.DESK) && this.s.hasCap(CAPS.INPUT); }
  get imagesReady() { return !this.blocked && this.s.clip?.canPasteImage(); }
  get imageFormat() { return 'image/png'; }

  sendText(text) { return this.composeContext !== undefined && this.s.osk.textInput.typeText(text, { literal: true }); }

  async sendImages(images, { finish, signal }) {
    for (const { blob } of images) {
      if (signal.aborted) return;
      const result = await this.s.clip.pasteImage(blob, signal);
      if (result !== true) {
        finish(result === 'timeout' ? whyText('timeout') : t('kb.imagePasteFailed'), 'bad');
        return;
      }
    }
    finish(t('terminal.imageSent'), 'ok');
  }

  beginIme() { this.s.video.beginIme(); }
  placeIme(area, stripTop) { this.s.video.placeIme(area, stripTop); }
  endIme(waitingForGeometry) { this.s.video.endIme(waitingForGeometry); }
  layout() {
    this.s.mousePad.layout();
    this.s.pointer.draw();
  }

  destroy() {
    const s = this.s;
    s.touch.stopInertia();
    s.mousePad.release();
    s.pip.destroy();
    s.video.reset();
    this.sound.reset();
    s.transfer.destroy();
    s.clip.destroy();
    s.pointer.destroy();
  }
}
