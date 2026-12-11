// The desktop, terminal and files page over a computer's workspace link.
import { $app } from '../../page-roots.js';
import { h } from '../../dom.js';
import { spinner } from '../../ui/controls.js';
import { singleWindowApp, store } from '../../env.js';
import { t } from '../../i18n.js';
import { CAPS, Control } from '../../proto.js';
import { observeDevices, state } from '../../state.js';
import { dialog } from '../page-dialogs.js';
import { pageComputers } from '../../terminals/computers.js';
import { typingQuestion } from '../../ui/terminal/shell/view.js';
import { offerMessage } from '../offer-message.js';
import { chosenDisplay } from './displays.js';
import { ConnectionDetails } from './connection-details.js';
import { Keyboard } from './keyboard.js';
import { OnscreenKeyboard } from './onscreen-keyboard.js';
import { Toolbar } from './toolbar.js';
import { Desktop } from './desktop.js';
import { DataView } from './data-view.js';
import { terminalDisconnectActions } from '../../ui/terminal/terminal-ui.js';
import { noteCard } from '../../ui/progress.js';

// What the stage says while the session is not active, by why.
const PERSON_INPUT = new Set([Control.KEY, Control.CHAR, Control.TEXT, Control.BUTTON, Control.WHEEL]);
const AWAY_TEXT = { network: 'session.reconnecting', host: 'session.hostAway', server: 'session.serverAway' };
// Like connection and recovery, the launch cover can wait up to 30 s.
const FIRST_CONTENT_TIMEOUT_MS = 30_000;

export class Session {
  constructor(device, { view = 'desktop', target, onFirstContent, onEnd = () => {} } = {}) {
    this.device = device;
    this.onFirstContent = onFirstContent;
    this.onEnd = onEnd;
    this.closed = false;
    this.link = pageComputers.link(device.id);
    this.id = this.link.deps.randomId();
    this.waiting = null;

    this.notice = noteCard('passive');
    this.notice.hidden = true;
    this.stack = h('div', { class: 'stack' }, this.notice);
    this.currentView = view;
    const desktop = device.caps?.includes(CAPS.DESK);
    const workspace = device.caps?.includes(CAPS.WORKSPACE);
    this.desktopStage = desktop ? h('div', { class: 'desktop-surface', hidden: view !== 'desktop' }) : undefined;
    this.stage = h('div', { class: view === 'terminal' ? 'stage terminal-stage' : 'stage', tabindex: '0', 'data-typing-target': true,
      'aria-label': t(view === 'terminal' ? 'terminal.title' : 'session.screen') }, this.desktopStage, this.stack);
    this.osk = this.createOnscreenKeyboard();
    this.desktop = desktop ? new Desktop(this) : null;
    this.workspace = workspace ? new DataView(this, view, target) : null;
    this.content = view === 'desktop' ? this.desktop : this.workspace;
    this.keyboard = this.createKeyboard(this.content.keyboardSink());
    const buttons = this.desktop?.buttons ?? this.workspace.buttons;
    for (const [name, button] of Object.entries(buttons)) if (button && name !== 'keyboard') button.classList.add('desktop-tool');
    this.desktop?.picture.classList.add('desktop-tool');
    this.toolbar = new Toolbar(this, { buttons, picture: this.desktop?.picture, view: this.workspace?.viewButton });
    const details = new ConnectionDetails(() => this.toolbar.closePanel(this.toolbar.routeButton), {
      useMethod: (id) => this.link.useMethod(id),
      reprobe: () => this.send({ t: Control.REPROBE }),
    });
    this.toolbar.addPanel('connection', this.toolbar.routeButton, () => details.el);
    this.details = details;
    this.toolbar.showAi(this.device);
    this.root = h('div', { class: 'session', 'data-view': view }, this.toolbar.el, this.toolbar.tab, this.stage,
      this.workspace?.files.el, this.toolbar.panels);
    $app.replaceChildren(this.root);

    this.toolbar.bind();
    this.keyboard.bind();
    this.bindPage();
    this.desktop?.bind();
    if (this.clip) this.unobserveDevices = observeDevices(() => this.clip.updateSharing());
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

    this.bindLink();
  }

  createOnscreenKeyboard() {
    return new OnscreenKeyboard({ stage: this.stage, stack: this.stack, root: () => this.root,
      deviceId: this.device.id, mac: () => this.device.os === 'macos', keyboard: () => this.keyboard,
      content: () => this.content, blocked: () => this.blocked, ready: () => this.remoteControlsReady(),
      layout: () => this.layout(), note: (text) => this.note(text), transfers: () => this.workspace?.transfers });
  }

  createKeyboard(sink) {
    return new Keyboard({ stage: this.stage, stack: this.stack, sink, textInput: this.osk.textInput,
      hardware: () => this.osk.noteHardwareKeyboard(), blocked: () => this.blocked,
      releaseAll: () => this.releaseAll(), full: () => this.toolbar.isFull });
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

  get connection() { return this.link.connection; }
  get control() { return this.link.channel; }

  bindLink() {
    const link = this.link;
    const updateMethods = () => this.details.updateMethods(this.connection.methodStatus(), this.connection.method.id);
    link.statsMode = () => this.currentView === 'desktop' ? this.desktop.statsMode : null;
    this.unbindLink = [
      link.on('channels', (channels) => this.useChannels(channels)),
      link.on('track', (event) => this.desktop?.track(event)),
      link.on('method', updateMethods),
      link.on('state', (event) => this.onState(event)),
      link.on('workspace', ({ event, value }) => this.onWorkspace(event, value)),
      link.on('message', (message) => this.onHostMessage(message)),
      link.on('desk', (message) => this.onDesk(message)),
      link.on('stats', ({ sample, health }) => {
        const connection = this.connection;
        this.details.updateMethods(connection.methodStatus(), connection.method.id, health.received);
        this.details.update({ ...sample, reprobe: this.hasCap(CAPS.REPROBE) && link.deskState === 'open' });
        this.toolbar.route(sample.path.route, true, sample.current.rtt);
      }),
      link.on('ended', (end) => this.onEnded(end)),
    ];
    const connection = this.connection;
    if (connection?.channels) this.useChannels(connection.channels);
    for (const track of link.tracks.values()) this.desktop?.track(track);
    if (this.caps) this.onHello(true);
    if (this.control?.access) this.workspace?.workspaceAccess();
    if (connection) this.onState({ state: connection.state, cause: connection.cause });
    this.releaseLink = pageComputers.use(this.device.id);
    if (!connection && !link.connection) link.retry();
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
    this.onLeavePage = (e) => {
      // A computer opened in the app's window uses Back to return to the tool.
      if (!this.closed && !(singleWindowApp() && history.state?.back === false)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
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

  get here() { return !!state.devices.find(({ id }) => id === this.device.id)?.here; }

  get connected() { return this.connection?.state === 'active' && this.channelOpen; }

  get channelOpen() { return this.inputChannel?.readyState === 'open'; }

  get blocked() { return !this.connected || this.content.blocked; }

  send(e) {
    const connection = this.connection;
    if (!connection || connection.ended || !this.channelOpen || this.content.canSend?.(e) === false) return false;
    const before = this.inputChannel.bufferedAmount;
    this.inputChannel.send(JSON.stringify(e));
    if (PERSON_INPUT.has(e.t)) this.link.noteDesktopInput(before);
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
    return el;
  }

  // ---- what the connection says ----

  // The connection's data channels, as soon as they exist.
  useChannels(channels) {
    this.inputChannel = channels.input;
    this.desktop?.useChannels(channels);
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
      this.details.updateMethods(this.connection.methodStatus(), this.connection.method.id);
      this.toolbar.route('connected', true);
      this.workspace?.active();
      if (this.currentView === 'desktop' && this.link.deskState === 'open') this.desktop.active();
    } else if (state === 'recovering') {
      if (was !== state) {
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

  onWorkspace(event, value) {
    if (event === 'hello') this.onHello(value);
    else if (event === 'access') this.workspace?.workspaceAccess(value);
    else if (event === 'list') this.workspace?.terminalList.listChanged();
    else if (event === Control.TERMINAL_SEND_OFFER) this.workspace?.terminalFiles.terminalSendOffer(value);
    else if (event === Control.OPEN_TERMINAL_URL_RESULT) this.workspace?.terminal.urlResult(value);
  }

  onHostMessage(message) {
    if (typeof message === 'string') {
      try { message = JSON.parse(message); } catch { return; }
    }
    if (this.link.deskState === 'open') this.desktop?.message(message);
  }

  onHello(first) {
    this.readmitting = false;
    this.desktop?.applyCaps(first);
    this.workspace?.applyCaps();
    if (this.closed) return;
    if (first && this.currentView === 'desktop') void this.openDesk();
    this.updateRemoteControls();
  }

  async openDesk(force = false) {
    const pending = this.deskOpening = Symbol();
    const view = await this.desktop.view();
    if (this.closed || this.currentView !== 'desktop' || pending !== this.deskOpening) return;
    this.setWaiting(t(this.desktop.waiting));
    this.link.openDesk({ view, display: chosenDisplay(this.device.id) ?? undefined, ...(force && { force }) });
  }

  onDesk(message) {
    if (this.currentView !== 'desktop') return;
    if (message.t === Control.DESK_OPENED) {
      this.desktop.sound.setShowing(true);
      this.send({ t: Control.LOCAL_CURSOR, on: true });
      this.keyboard.needSync();
      this.desktop.active();
    } else {
      this.desktop.sound.setShowing(false);
      this.desktop.recover();
      this.desktop.reconnect();
      this.releaseAll();
      if (message.why === 'active') {
        this.ready();
        const [heading, text, label] = typingQuestion(message.holder?.name ?? this.device.name);
        dialog(heading, text, [
          { label: t('common.cancel'), run: () => this.workspace ? this.showView('terminal', 'choose') : this.leave() },
          { label, primary: true, run: () => { if (!this.closed) void this.openDesk(true); } },
        ]);
        this.firstContent();
      } else if (message.t === Control.DESK_REFUSED || ['ended', 'taken'].includes(message.reason)) {
        this.ready();
        const info = offerMessage({ reason: message.why ?? message.reason }, { view: 'desktop', t });
        const text = message.reason === 'taken' ? t('session.takenTitle', { name: message.by }) : info?.text ?? info?.title;
        this.showNotice(text);
        this.firstContent();
      }
    }
    this.updateRemoteControls();
  }

  showView(view, target, chosen, group) {
    if (view === 'desktop' ? !this.desktop : !this.workspace) return;
    if (view === 'terminal' && target !== undefined) {
      if (target === 'choose') {
        this.workspace.choosingTerminal = true;
      } else {
        this.workspace.choosingTerminal = false;
        this.workspace.terminal.select(target, { chosen, group });
      }
    }
    const changed = view !== this.currentView;
    if (changed) {
      this.releaseAll();
      if (this.currentView === 'desktop') {
        this.desktop.sound.setShowing(false);
        this.link.closeDesk();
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
      if (view === 'desktop' && this.link.deskState === 'closed') void this.openDesk();
      if (view === 'terminal' && target !== undefined) {
        if (this.workspace.choosingTerminal) this.workspace.openChooser();
        else if (!this.workspace.workspaceBlocked) this.workspace.terminal.resume();
      }
      return;
    }
    if (view === 'desktop') {
      this.osk.button.hidden = !this.hasCap(CAPS.INPUT);
      this.setWaiting(t(this.desktop.waiting));
      void this.openDesk();
      this.stage.focus({ preventScroll: true });
    }
    this.toolbar.fit();
    this.updateRemoteControls();
  }

  // Capabilities for the open session, from the control-channel hello.
  get caps() { return this.control?.caps; }
  hasCap(cap) { return !!this.caps && this.caps.has(cap); }
  get takeover() { return this.hasCap(CAPS.WORKSPACE); }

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
    this.link.closeDesk();
    this.finish({ reason: 'left' });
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
    if (end.established && this.link.canRetry) {
      this.readmitting = true;
      this.toolbar.route('reconnecting');
      this.desktop?.reconnect();
      this.workspace?.reconnect();
      return;
    }
    this.finish(end);
  }

  finish(end) {
    if (this.closed) return;
    this.closed = true;
    this.link.closeDesk();
    this.unobserveDevices?.();
    for (const unbind of this.unbindLink ?? []) unbind();
    this.link.statsMode = undefined;
    this.releaseLink?.();
    this.releaseAll();
    clearTimeout(this.firstContentTimer);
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
