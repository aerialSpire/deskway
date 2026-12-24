// One computer's desktop on its workspace link: the picture, what goes into it, and the seat that allows it. It lives
// as long as the workspace shows this computer; hidden, it gives the seat back and keeps its choices.
import { h, onVisibleArea } from '../../core/dom.js';
import { singleWindowApp, store } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { observeDevices, setLiveDesktop, state } from '../../frames/app/state.js';
import { noteCard } from '../../ui/progress.js';
import { aiSessions } from '../../pages/common.js';
import { chosenDisplay } from './displays.js';
import { Desktop } from './desktop.js';
import { Keyboard } from '../../ui/input/keyboard.js';
import { OnscreenKeyboard } from '../../ui/input/onscreen-keyboard.js';
import { DesktopBar } from './bar.js';
import { isHandheld, systemKeys } from '../../models/device-kind.js';
import { devicePanel } from '../device/panel.js';

const PERSON_INPUT = new Set([Control.KEY, Control.CHAR, Control.TEXT, Control.BUTTON, Control.WHEEL, Control.TOUCH]);

export class RemoteDesktop {
  // `notice({ kind, name })` says why there is no picture ('taken', 'ended', 'refused', 'typing') or null when there is one.
  // `layered`: shown in the workspace's layer, it never takes the whole screen by itself.
  // `dropFiles(dropped)`: files dropped on the picture.
  constructor({ link, area, use, notice, end, dropFiles, transferCenter, layered = false }) {
    Object.assign(this, { link, device: link.device, area, use, notice, layered, dropFiles, shown: false, closed: false });
    // The mouse buttons held down on the computer, as sent.
    this.buttonsDown = new Set();
    this.stack = h('div', { class: 'stack' });
    this.desktopStage = h('div', { class: 'desktop-surface' });
    this.stage = h('div', { class: 'stage', tabindex: '0', 'data-typing-target': true, 'aria-label': t('session.screen'), 'data-i18n-attr': 'aria-label=session.screen' }, this.desktopStage, this.stack);
    this.toolbar = new DesktopBar({ deviceId: this.device.id, screen: () => this.el, stage: this.stage, end });
    this.osk = new OnscreenKeyboard({ stage: this.stage, stack: this.stack, root: () => this.el, deviceId: this.device.id,
      mac: () => this.device.os === 'macos', keyboard: () => this.keyboard, content: () => this.desktop, blocked: () => this.blocked,
      ready: () => this.ready, layout: () => this.layout(), note: (text) => this.note(text), transfers: () => undefined });
    this.transferCenter = transferCenter;
    this.desktop = new Desktop(this);
    this.keyboard = new Keyboard({ stage: this.stage, stack: this.stack, sink: this.desktop.keyboardSink(), textInput: this.osk.textInput,
      hardware: () => this.osk.noteHardwareKeyboard(), blocked: () => this.blocked, releaseAll: () => this.releaseAll(),
      full: () => this.toolbar.isFull, enabled: () => this.shown });
    this.tools = isHandheld(this.device) ? devicePanel({ device: this.device, link,
      // Under the picture it stands where the on-screen keyboard would.
      openedBelow: () => this.osk.showManually(false) }) : undefined;
    this.toolbar.use({ displays: this.displays, buttons: this.desktop.buttons, picture: this.desktop.picture, tools: this.tools?.button,
      keys: systemKeys(this.device), press: (code) => { this.keyboard.press(code, true); this.keyboard.press(code, false); } });
    this.el = h('section', { class: 'session', 'data-view': 'desktop', 'aria-label': t('terminal.desktop'), 'data-i18n-attr': 'aria-label=terminal.desktop' }, this.stage, ...this.tools ? [this.tools.el] : [], this.toolbar.el, this.toolbar.panels);
    this.tools?.within(this.el);
    area.append(this.el);
    this.keyboard.bind();
    this.desktop.bind();
    this.toolbar.drawDisplays();
    this.lifetime = new AbortController();
    const { signal } = this.lifetime;
    const away = () => this.releaseAll();
    const back = () => { if (!document.hidden) this.keyboard.needSync(); };
    window.addEventListener('blur', away, { signal });
    window.addEventListener('focus', back, { signal });
    document.addEventListener('visibilitychange', () => { away(); back(); }, { signal });
    // The browser takes Ctrl+W and the like before the page: closing it over a live desktop asks first. An app with one
    // window leaves by its own Back, without the browser's question.
    window.addEventListener('beforeunload', (event) => {
      if (!this.shown || !this.live || singleWindowApp()) return;
      event.preventDefault();
      event.returnValue = '';
    }, { signal });
    // Wherever this desktop is shown (its tool, a pane, the layer, its own window), its keyboard and picture stay clear
    // of the system's keyboard.
    onVisibleArea(() => this.layout(), signal);
    this.toolbar.showStatus(link.status, this.device);
    this.unbind = [
      link.on('status', status => { this.toolbar.showStatus(status, this.device); this.tools?.refresh(); }),
      observeDevices((devices) => {
        this.device = devices.find(({ id }) => id === this.device.id) ?? this.device;
        this.clip.updateSharing();
        this.toolbar.showAi(aiSessions(this.device), (text, ms) => this.note(text, ms));
        this.tools?.update(this.device);
      }),
      link.on('channels', (channels) => this.useChannels(channels)),
      link.on('track', (event) => this.desktop.track(event)),
      link.on('transport', (active) => this.onTransport(active)),
      link.on('workspace', ({ event, value }) => { if (event === 'hello') this.onHello(value); this.tools?.refresh(); }),
      link.on('pointed', (place) => this.marks.point(place)),
      link.on('message', (message) => { if (this.live) this.desktop.message(message); }),
      link.on('desk', (message) => this.onDesk(message)),
      link.on('ended', () => { this.releaseAll(); this.desktop.reconnect(); this.tools?.refresh(); }),
    ];
    this.marks.point(link.pointed ?? null);
  }

  get connection() { return this.link.connection; }
  get caps() { return this.link.channel?.caps; }
  get currentView() { return this.shown ? 'desktop' : ''; }
  get here() { return !!state.devices.find(({ id }) => id === this.device.id)?.here; }
  get live() { return this.link.deskState === 'open'; }
  get channelOpen() { return this.inputChannel?.readyState === 'open'; }
  get connected() { return this.link.active && this.channelOpen; }
  get ready() { return this.shown && this.connected && !!this.caps && this.live; }
  get blocked() { return !this.shown || !this.connected || this.desktop.blocked; }
  hasCap(cap) { return !!this.caps?.has(cap); }
  onHostMessage(message) { if (this.live) this.desktop.message(typeof message === 'string' ? JSON.parse(message) : message); }

  show() {
    if (this.shown) return;
    this.shown = true;
    setLiveDesktop(this);
    this.el.hidden = false;
    this.release = this.use(this.device.id);
    this.tools?.show();
    this.link.statsMode = () => (this.shown ? this.desktop.statsMode : null);
    if (this.connection?.channels) this.useChannels(this.connection.channels);
    for (const track of this.link.tracks.values()) this.desktop.track(track);
    if (this.caps) this.onHello(true);
    this.onTransport(this.link.active);
    this.keyboard.needSync();
    this.stage.focus({ preventScroll: true });
    // Taking over goes full screen when this device asked for it, with the press that allows it.
    if (!this.layered && store.get('deskway.autofull') === '1' && navigator.userActivation?.isActive && !this.toolbar.isFull) void this.toolbar.toggleFullscreen();
  }

  hide() {
    if (!this.shown) return;
    this.releaseAll();
    this.osk.setAvailable(false);
    this.osk.resetActions();
    this.toolbar.closePanel();
    if (this.toolbar.isFull) void this.toolbar.toggleFullscreen();
    this.desktop.sound.setShowing(false);
    this.desktop.recover();
    if (document.pointerLockElement) document.exitPointerLock?.();
    if (document.pictureInPictureElement) document.exitPictureInPicture?.().catch(() => {});
    this.shown = false;
    this.tools?.hide();
    setLiveDesktop(null);
    this.link.closeDesk();
    this.link.statsMode = undefined;
    this.release?.();
    this.release = undefined;
    this.el.hidden = true;
  }

  async open({ force = false } = {}) {
    const asked = this.asked = Symbol();
    const view = await this.desktop.view();
    if (this.closed || !this.shown || asked !== this.asked) return;
    this.link.openDesk({ view, display: chosenDisplay(this.device.id) ?? undefined, ...(force && { force }) });
  }

  useChannels(channels) {
    this.inputChannel = channels.input;
    this.desktop.useChannels(channels);
  }

  onTransport(active) {
    this.desktopStage.toggleAttribute('data-link-lost', !active);
    if (active) {
      if (this.shown && this.live) this.desktop.active();
    } else {
      this.releaseAll();
      this.keyboard.needSync();
      this.desktop.recover();
    }
    this.updateRemoteControls();
  }

  onHello(first) {
    this.desktop.applyCaps(first);
    if (first && this.shown) void this.open();
    this.updateRemoteControls();
  }

  onDesk(message) {
    if (!this.shown) return;
    if (message.t === Control.DESK_OPENED) {
      this.notice(null);
      this.desktop.sound.setShowing(true);
      this.send({ t: Control.LOCAL_CURSOR, on: true });
      this.keyboard.needSync();
      this.desktop.active();
    } else {
      this.desktop.sound.setShowing(false);
      this.desktop.recover();
      this.desktop.reconnect();
      this.releaseAll();
      if (message.why === 'active') this.notice({ kind: 'typing', name: message.holder?.name });
      else if (message.t === Control.DESK_REFUSED) this.notice({ kind: 'refused', reason: message.why });
      else if (message.reason === 'taken' || message.reason === 'ended') this.notice({ kind: message.reason, name: message.by });
    }
    this.updateRemoteControls();
  }

  send(message) {
    const { connection } = this;
    if (!connection || connection.ended || !this.channelOpen || this.desktop.canSend(message) === false) return false;
    const before = this.inputChannel.bufferedAmount;
    this.inputChannel.send(JSON.stringify(message));
    if (message.t === Control.BUTTON) this.buttonsDown[message.d ? 'add' : 'delete'](message.b);
    if (PERSON_INPUT.has(message.t)) this.link.noteDesktopInput(before);
    return true;
  }

  sendMove(json) {
    if (!this.blocked && this.moveChannel?.readyState === 'open') this.moveChannel.send(json);
  }

  // Lets go of every key held, on the screen and on the physical keyboard, and of the mouse buttons.
  releaseAll() {
    this.osk.release();
    this.keyboard.release();
    for (const b of this.buttonsDown) this.send({ t: Control.BUTTON, b, d: false, x: this.pointer.cursor.x, y: this.pointer.cursor.y });
    this.buttonsDown.clear();
  }

  // A key or a mouse button held on the computer: a press elsewhere does not take the desktop away then.
  get holds() { return this.buttonsDown.size > 0 || this.keyboard.pressed.size > 0; }

  note(text, ms = 3000, { passive = false } = {}) {
    const el = noteCard(passive ? 'passive' : '', text);
    this.stack.append(el);
    setTimeout(() => el.remove(), ms);
    return el;
  }

  updateRemoteControls() {
    const { ready } = this;
    this.toolbar.setRemoteAvailable(ready);
    const input = !this.closed && ready && this.hasCap(CAPS.INPUT);
    this.osk.setAvailable(input);
    this.mousePad.setAvailable(input);
    this.osk.keypad?.toggleAttribute('inert', this.blocked);
    this.osk.refreshActions();
    this.desktop.updateControls(ready);
    this.layout();
  }

  layout() {
    if (!this.shown) return;
    this.osk.layout();
    this.desktop.layout();
  }

  destroy() {
    this.hide();
    this.closed = true;
    for (const unbind of this.unbind) unbind();
    this.lifetime.abort();
    this.tools?.destroy();
    this.desktop.destroy();
    this.keyboard.destroy();
    this.toolbar.destroy();
    this.el.remove();
  }
}
