// A browser session and the chrome around its desktop or data-only views.
// Connection owns negotiation and liveness. The view owns what that connection carries.
import { $app, h, spinner } from '../dom.js';
import { store, randomId } from '../env.js';
import { t } from '../i18n.js';
import { socket } from '../net.js';
import { proveOffer, checkAnswer, currentRoots } from '../controller-login.js';
import { updateID } from '../host-key.js';
import { CAPS, PROTOCOL_VERSION, MIN_VERSION, Control, takeover } from '../proto.js';
import { dialog } from '../dialogs.js';
import { Connection, supportsUnified } from './connection.js';
import { chosenDisplay } from './displays.js';
import { ConnectionStats } from './connection-stats.js';
import { ConnectionDetails } from './connection-details.js';
import { Keyboard } from './keyboard.js';
import { OnscreenKeyboard } from './onscreen-keyboard.js';
import { supportsReplayGzip } from './terminal-channel.js';
import { Toolbar } from './toolbar.js';
import { Desktop } from './desktop.js';
import { DataView } from './data-view.js';
import { terminalDisconnectActions } from '../terminal-ui.js';
import { noteCard } from './progress.js';

// What the stage says while the session is not active, by why.
const AWAY_TEXT = { network: 'session.reconnecting', host: 'session.hostAway', server: 'session.serverAway' };
// Like connection and recovery, the launch cover can wait up to 30 s.
const FIRST_CONTENT_TIMEOUT_MS = 30_000;

export class Session {
  constructor(device, { force = false, view = 'desktop', target, deviceStatus = () => device, onFirstContent, onEnd = () => {} } = {}) {
    this.device = device;
    this.onFirstContent = onFirstContent;
    this.onEnd = onEnd;
    this.closed = false;
    this.id = randomId();
    this.pageHandle = updateID();
    // The computer's capabilities, from its hello on the control channel.
    this.caps = null;
    this.waiting = null;

    this.notice = noteCard('passive');
    this.notice.hidden = true;
    this.stack = h('div', { class: 'stack' }, this.notice);
    this.mode = supportsUnified(device) ? 'unified' : view === 'desktop' ? 'desktop' : 'data';
    this.currentView = view;
    const desktop = this.mode !== 'data';
    const workspace = this.mode !== 'desktop';
    this.desktopStage = desktop ? h('div', { class: 'desktop-surface', hidden: view !== 'desktop' }) : undefined;
    this.stage = h('div', { class: view === 'terminal' ? 'stage terminal-stage' : 'stage', tabindex: '0', 'data-typing-target': true,
      'aria-label': t(view === 'terminal' ? 'terminal.title' : 'session.screen') }, this.desktopStage, this.stack);
    this.osk = new OnscreenKeyboard(this);
    this.desktop = desktop ? new Desktop(this) : null;
    this.workspace = workspace ? new DataView(this, view, target, deviceStatus) : null;
    this.content = view === 'desktop' ? this.desktop : this.workspace;
    this.keyboard = new Keyboard(this, this.content.keyboardSink());
    const buttons = this.desktop?.buttons ?? this.workspace.buttons;
    for (const button of buttons) if (button && button !== this.osk.button) button.classList.add('desktop-tool');
    this.toolbar = new Toolbar(this, buttons, this.desktop?.picture ?? [], this.workspace?.navigation);
    const details = new ConnectionDetails(() => this.toolbar.closePanel(this.toolbar.routeButton), {
      relay: (on) => this.connection?.useRelay(on),
      reprobe: () => this.send({ t: Control.REPROBE }),
    });
    this.toolbar.addPanel('connection', this.toolbar.routeButton, () => details.el);
    this.connectionStats = new ConnectionStats(() => this.content.statsMode, (sample) => {
      const { relayOnly, canRelay } = this.connection;
      this.toolbar.route(sample.path.route, details.update({ ...sample, relayOnly, canRelay, reprobe: this.hasCap(CAPS.REPROBE) }));
    });
    this.toolbar.showAi(this.device);
    this.root = h('div', { class: 'session', 'data-view': view }, this.toolbar.el, this.toolbar.tab, this.stage,
      this.workspace?.files.el, this.toolbar.panels);
    $app.replaceChildren(this.root);

    this.toolbar.bind();
    this.keyboard.bind();
    this.bindPage();
    this.desktop?.bind();
    this.workspace?.bind();
    if (!this.stage.hidden) this.stage.focus();
    this.toolbar.show();

    // Taking over goes full screen, unless this device turned that off. A browser allows that
    // only right after a tap or a key: a session started without one (a computer's own window,
    // opened by the press in another) goes full screen at its first tap or key instead.
    if (store.get('deskway.autofull') !== '0') {
      if (navigator.userActivation?.isActive ?? true) this.toolbar.toggleFullscreen();
      else this.fullAtFirstInput();
    }
    // The stage reports progress until its contents are ready.
    if (!this.workspace?.terminal.showWaiting()) this.setWaiting(t('session.connecting'));

    this.connect(this.id, force);
  }

  // Full screen at the first tap or key that the browser counts as one (it passes on as usual).
  fullAtFirstInput() {
    const events = ['pointerdown', 'pointerup', 'keydown'];
    const go = () => {
      if (!(navigator.userActivation?.isActive ?? true)) return;
      for (const e of events) this.root.removeEventListener(e, go, true);
      if (!this.closed && !this.toolbar.isFull) this.toolbar.toggleFullscreen();
    };
    for (const e of events) this.root.addEventListener(e, go, true);
  }

  connect(id, force = false, terminalReturn) {
    const page = `${this.readmitting ? '=' : '+'}${this.pageHandle}`;
    this.connection = new Connection({
      id,
      device: this.device,
      force,
      mode: this.mode,
      page: terminalReturn ? `${page}/${terminalReturn.session}/${terminalReturn.id}` : page,
      deps: {
        socket,
        Peer: RTCPeerConnection,
        sign: async (details) => {
          const roots = await currentRoots();
          if (!roots) throw new Error('nokey');
          return proveOffer(roots, details);
        },
        verify: async (details) => {
          const roots = await currentRoots();
          return roots ? checkAnswer(roots, details) : 'bad';
        },
        chosenDisplay,
        view: () => this.desktop?.view() || { w: 0, h: 0, maxW: 0, maxH: 0, fps: 0 },
        timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
      },
    });
    this.connection
      .on('channels', (c) => this.useChannels(c))
      .on('track', (e) => this.desktop?.track(e))
      .on('state', (s) => this.onState(s))
      .on('ended', (end) => this.onEnded(end));
    const connection = this.connection;
    void connection.start().catch(() => connection.end('failed'));
  }

  // The page around the session: resizing, leaving, hiding.
  bindPage() {
    // Keep the input bar and picture together within the visible viewport.
    this.onResize = () => this.layout();
    window.addEventListener('resize', this.onResize);
    window.screen.orientation?.addEventListener('change', this.onResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this.onResize);
      window.visualViewport.addEventListener('scroll', this.onResize);
    }
    navigator.virtualKeyboard?.addEventListener('geometrychange', this.onResize);
    // The browser takes Ctrl+W and the like before the page outside full screen: closing the
    // tab with a session open asks first.
    this.onLeavePage = (e) => { if (!this.closed) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', this.onLeavePage);
    this.onHidden = () => this.releaseAll();
    document.addEventListener('visibilitychange', this.onHidden);
    window.addEventListener('blur', this.onHidden);
    // Back in front: the lock and modifier state may have changed meanwhile.
    this.onFront = () => {
      if (document.hidden) return;
      this.keyboard.needSync();
      this.workspace?.terminalList.recordCurrentOutput();
    };
    document.addEventListener('visibilitychange', this.onFront);
    window.addEventListener('focus', this.onFront);
  }

  // Everything floating over the screen, placed again. The keyboard first: the room it leaves
  // is where the others go.
  layout() {
    this.osk.layout();
    if (this.toolbar.panelKind) this.toolbar.placePanels();
    this.content.layout?.();
  }

  // ---- for the session's parts ----

  get connected() { return this.connection?.state === 'active' && this.channelOpen; }

  get channelOpen() { return this.inputChannel?.readyState === 'open'; }

  get blocked() { return !this.connected || this.content.blocked; }

  send(e) {
    if (!this.channelOpen || this.connection.ended || this.content.canSend?.(e) === false) return false;
    this.inputChannel.send(JSON.stringify(e));
    return true;
  }

  sendMove(json) {
    if (this.currentView !== 'desktop' || this.blocked) return;
    if (this.moveChannel && this.moveChannel.readyState === 'open') this.moveChannel.send(json);
  }

  // Lets go of every key held, on the screen and on the physical keyboard.
  releaseAll() {
    this.osk.release();
    this.keyboard.release();
  }

  // A short note in the column at the top right, gone after a moment.
  note(text, ms = 3000, { passive = false } = {}) {
    const el = noteCard(passive ? 'passive' : '', text);
    this.stack.append(el);
    setTimeout(() => el.remove(), ms);
  }

  // ---- what the connection says ----

  // The connection's data channels, as soon as they exist.
  useChannels(channels) {
    this.inputChannel = channels.input;
    channels.input.onmessage = (e) => this.onHostMessage(e.data);
    this.desktop?.useChannels(channels);
    this.workspace?.useChannels(channels);
  }

  // The stage explains what is being waited for. Only a change of connection state starts or
  // stops measurements or changes the controls; a signaling event can repeat the same state.
  onState({ state, cause }) {
    const was = this.lastConnectionState;
    this.lastConnectionState = state;
    if (was !== state) this.updateRemoteControls();
    if (state === 'active') {
      if (was === state) return;
      if (this.onFirstContent && this.firstContentTimer === undefined) {
        this.firstContentTimer = setTimeout(() => this.firstContent(), FIRST_CONTENT_TIMEOUT_MS);
      }
      if (!this.workspace?.terminal.showWaiting()) {
        if (this.waiting) this.setWaiting(t(this.content.waiting));
        else this.showNotice(null);
      }
      this.toolbar.route('connected');
      this.connectionStats.start(this.connection.pc);
      if (!this.helloSent) {
        const caps = this.workspace ? [CAPS.SHELLS] : [];
        if (this.workspace && supportsReplayGzip()) caps.push(CAPS.REPLAY_GZIP);
        const hello = { t: Control.HELLO, version: PROTOCOL_VERSION, caps };
        this.helloSent = this.send(hello) && hello;
      }
      this.workspace?.active();
      if (this.currentView === 'desktop') this.desktop.active();
      if (this.mode === 'unified' && this.caps) this.requestVideo();
    } else if (state === 'recovering') {
      if (was !== state) {
        this.connectionStats.stop();
        this.releaseAll();
        this.keyboard.needSync();
        this.desktop?.recover();
        this.workspace?.recover();
      }
      this.toolbar.route('reconnecting');
      if (!this.workspace?.terminal.showWaiting()) this.showNotice(t(this.content.recoveringNotice || AWAY_TEXT[cause]));
    } else if (state === 'connecting') {
      if (!this.workspace?.terminal.showWaiting()) this.setWaiting(t(cause === 'network' ? 'session.connecting' : AWAY_TEXT[cause]));
    }
  }

  onHostMessage(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === Control.HELLO) { this.onHello(m); return; }
    // Until the computer's control hello nothing it says is taken, and nothing says anything
    // about its version (pointer positions on the move channel can arrive first): `old` is
    // decided from the hello only.
    if (!this.caps) return;
    if (m.t === Control.SEND_RATE) this.connectionStats.report(m);
    else if (m.t === Control.WORKSPACE_ACCESS && this.mode === 'unified') this.workspace.workspaceAccess(m);
    else if (m.t === Control.WORKSPACE_UNLOCK_RESULT && this.mode === 'unified') this.workspace.accessCard.result(m);
    else if (m.t === Control.TERMINAL_LIST) this.workspace?.terminalList.receive(m);
    else if (m.t === Control.TERMINAL_GROUP_RESULT) this.workspace?.terminalList.terminalGroupResult(m);
    else if (m.t === Control.TERMINAL_SEND_OFFER) this.workspace?.terminalFiles.terminalSendOffer(m);
    else if (m.t === Control.END_TERMINAL_RESULT) this.workspace?.terminalList.endTerminalResult(m);
    else if (m.t === Control.SHELL_SETTINGS) this.workspace?.shellSettings(m);
    else if (m.t === Control.SET_SHELL_RESULT) this.workspace?.shellSetResult(m);
    else if (m.t === Control.OPEN_TERMINAL_URL_RESULT && this.mode === 'unified') this.workspace?.terminal.urlResult(m);
    else if (this.mode === 'unified' && m.t === Control.DESKTOP_VIDEO_STATE) {
      if (m.seq === this.videoSeq && this.currentView === 'desktop') {
        if (m.state === 'no-display') this.video.onCapture('no-display');
        if (m.state === 'ready') {
          this.video.onCapture('ready');
          this.ready();
        }
      }
    } else this.desktop?.message(m);
  }

  // The computer's hello says what it can do; a later one (a newer one from the same computer)
  // updates that. The first also starts what waits for the computer to be known.
  onHello(m) {
    if (!(m.version >= MIN_VERSION)) { this.connection.end('old'); return; }
    this.readmitting = false;
    const first = !this.caps;
    this.caps = new Set(Array.isArray(m.caps) ? m.caps : []);
    if (first) this.replayGzip = !!this.helloSent?.caps?.includes(CAPS.REPLAY_GZIP) && this.hasCap(CAPS.REPLAY_GZIP);
    this.desktop?.applyCaps(first);
    this.workspace?.applyCaps();
    if (this.closed) return;
    if (this.mode === 'unified' && first) this.requestVideo();
    this.updateRemoteControls();
    this.layout();
  }

  requestVideo() {
    const show = this.currentView === 'desktop';
    this.desktop.sound.setShowing(show);
    if (!this.caps) return;
    this.videoSeq = ((this.videoSeq ?? 0) + 1) >>> 0;
    this.send({ t: Control.DESKTOP_VIDEO, seq: this.videoSeq, show });
  }

  showView(view, target, take, group) {
    if (!this.workspace || (view === 'desktop' && this.mode !== 'unified')) return;
    if (view === 'terminal' && target !== undefined) {
      if (target === 'choose') {
        this.workspace.choosingTerminal = true;
      } else {
        this.workspace.choosingTerminal = false;
        this.workspace.terminal.select(target, take, undefined, { group });
      }
    }
    const changed = view !== this.currentView;
    if (changed) {
      this.releaseAll();
      if (this.currentView === 'desktop') {
        this.desktop.recover();
        if (document.pointerLockElement) document.exitPointerLock?.();
        if (document.pictureInPictureElement) document.exitPictureInPicture?.().catch(() => {});
      }
      this.osk.setAvailable(false);
      this.osk.resetActions();
      this.currentView = view;
      this.content = view === 'desktop' ? this.desktop : this.workspace;
      this.keyboard.sink = this.content.keyboardSink();
      this.keyboard.needSync();
      this.root.dataset.view = view;
      this.stage.classList.toggle('terminal-stage', view === 'terminal');
      this.stage.setAttribute('aria-label', t(view === 'terminal' ? 'terminal.title' : 'session.screen'));
      if (this.desktopStage) this.desktopStage.hidden = view !== 'desktop';
      this.workspace.show(view);
    }
    if (view === 'desktop' && target !== undefined) this.displays.choose(target);
    if (!changed) {
      if (view === 'terminal' && target !== undefined) {
        if (this.workspace.choosingTerminal) this.workspace.openChooser();
        else if (!this.workspace.workspaceBlocked) this.workspace.terminal.resume();
      }
      return;
    }
    if (view === 'desktop') {
      this.osk.button.hidden = !this.hasCap(CAPS.INPUT);
      this.setWaiting(t(this.desktop.waiting));
      this.desktop.active();
      this.stage.focus({ preventScroll: true });
    }
    if (this.mode === 'unified') this.requestVideo();
    this.toolbar.fit();
    this.updateRemoteControls();
  }

  // Capabilities for the open session, from the control-channel hello.
  hasCap(cap) { return !!this.caps && this.caps.has(cap); }
  get takeover() { return takeover([...(this.caps ?? [])]); }

  remoteControlsReady() { return this.connected && !!this.caps && (this.content.controlsReady ?? true); }

  updateRemoteControls() {
    const ready = this.remoteControlsReady();
    this.toolbar.setRemoteAvailable(ready);
    const desktopInput = ready && this.currentView === 'desktop' && this.hasCap(CAPS.INPUT);
    const available = !this.closed && !this.readmitting && this.lastConnectionState !== 'recovering';
    this.osk.setAvailable(available && (this.content.keyboardAvailable ?? desktopInput));
    this.mousePad?.setAvailable(available && desktopInput);
    this.osk.keypad?.toggleAttribute('inert', !ready);
    this.osk.refreshActions();
    const sending = ready && this.currentView === 'terminal' && !!this.workspace.terminal.stream?.slowInput;
    this.toolbar.setTerminalSending(sending);
    this.osk.compose.setSending(sending);
    this.content.updateControls?.(ready);
    this.layout();
  }

  // ---- what the stage says about the connection ----

  // A neutral progress message on the stage, cleared when the view is ready.
  setWaiting(content, centerIn, { busy = true } = {}) {
    this.waiting = this.noticeId = Symbol();
    this.placeNotice(centerIn);
    this.notice.hidden = false;
    this.notice.replaceChildren(...(busy ? [spinner(), content] : [content]));
    return this.noticeId;
  }

  ready(noticeId = this.noticeId) {
    if (this.waiting && noticeId === this.noticeId) { this.waiting = null; this.showNotice(null); }
  }

  firstContent() {
    if (this.closed || !this.onFirstContent) return;
    clearTimeout(this.firstContentTimer);
    const notify = this.onFirstContent;
    this.onFirstContent = null;
    notify();
  }

  showNotice(text) {
    // The waiting message stays until the view is ready.
    if (!text && this.waiting) return;
    this.placeNotice();
    this.noticeId = Symbol();
    this.notice.hidden = !text;
    this.notice.replaceChildren(...(text ? [h('span', { class: 'dot warn', 'aria-hidden': 'true' }), text] : []));
  }

  flash(text) {
    clearTimeout(this.flashTimer);
    this.placeNotice();
    this.noticeId = Symbol();
    this.notice.hidden = false;
    this.notice.replaceChildren(h('span', { class: 'dot ok', 'aria-hidden': 'true' }), text);
    this.flashTimer = setTimeout(() => { if (this.notice.textContent === text) this.notice.hidden = true; }, 4000);
  }

  placeNotice(centerIn) {
    const parent = centerIn ?? this.stack;
    this.notice.classList.toggle('terminal-opening', !!centerIn);
    if (this.notice.parentElement !== parent) parent.prepend(this.notice);
  }

  // ---- ending ----

  // The person ends the session (Disconnect, the back gesture, leaving the page).
  leave() {
    this.connection.end('left');
  }

  // Ending a session by accident is costly (a long task loses its watcher), so it asks.
  confirmLeave() {
    const busy = this.content.busy;
    const leave = () => this.leave();
    const title = t('leave.title', { name: this.device.name });
    if (this.content.hasTerminal && this.content.keeps) {
      dialog(title, t('terminal.leaveKeeping'),
        terminalDisconnectActions(t, () => this.content.terminate(), leave, this.connected && this.content.canClose));
      return;
    }
    const text = this.content.hasTerminal ? t('terminal.leave')
      : this.content.currentView ? t('files.leave') : busy ? t('leave.textBusy', { n: busy }) : t('leave.text');
    dialog(title, text, [
      { label: t('common.cancel') },
      { label: t('tb.disconnect'), primary: true, run: leave },
    ]);
  }

  // The connection ended, however: everything of the session stops, then the page is told.
  onEnded(end) {
    if (this.closed) return;
    this.releaseAll();
    this.osk.setAvailable(false);
    this.osk.resetActions();
    this.mousePad?.setAvailable(false);
    if (end.established && ['failed', 'gone'].includes(end.reason)
        && (this.workspace?.transfers.unfinished || this.workspace?.hasTerminal) && !this.readmitting) {
      const id = this.workspace.hasTerminal ? this.workspace.terminal.selection : undefined;
      const terminalReturn = id == null ? undefined : { session: this.connection.id, id };
      this.readmitting = true;
      this.connectionStats.stop();
      this.toolbar.route('reconnecting');
      this.caps = null;
      this.helloSent = false;
      this.replayGzip = false;
      this.desktop?.reconnect();
      this.workspace.reconnect();
      this.connect(randomId(), false, terminalReturn);
      return;
    }
    this.closed = true;
    clearTimeout(this.firstContentTimer);
    this.connectionStats.stop();
    clearTimeout(this.flashTimer);
    this.workspace?.destroy();
    this.desktop?.destroy();
    this.keyboard.destroy();
    document.removeEventListener('visibilitychange', this.onFront);
    window.removeEventListener('focus', this.onFront);
    window.removeEventListener('beforeunload', this.onLeavePage);
    document.removeEventListener('visibilitychange', this.onHidden);
    window.removeEventListener('blur', this.onHidden);
    window.removeEventListener('resize', this.onResize);
    window.screen.orientation?.removeEventListener('change', this.onResize);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this.onResize);
      window.visualViewport.removeEventListener('scroll', this.onResize);
    }
    navigator.virtualKeyboard?.removeEventListener('geometrychange', this.onResize);
    this.toolbar.destroy();
    this.onEnd(end);
  }
}
