// One set of session controls, docked beneath the system caption or floating over the picture.
import { $dialogs } from '../../page-roots.js';
import { h, svg } from '../../dom.js';
import { computerIcon, ICONS, spinner } from '../../ui/controls.js';
import { aiNames, allAiNames } from '../../ui/ai-names.js';
import { aiSessions, aiUsing } from '../common.js';
import { computerState, latencyText } from '../computer-status.js';
import { busy } from '../../session/workspace-state.js';
import { t } from '../../i18n.js';
import { FloatingBar } from '../../ui/floating-bar.js';
import { toolButton } from '../../ui/tool-button.js';

import { orientation, standalone, windowControlsOverlay } from '../../env.js';
import { dropdown } from '../../ui/menu.js';
import { setText, syncChildLists } from '../../ui/dom-update.js';
import { captionDivider, dragSpace, fitRow, fold, followCaptionFocus, labelLayoutSwitch, watchRows, windowLayout, windowTitle } from '../../ui/window-title.js';

export class Toolbar {
  constructor(s, { buttons = {}, picture, view } = {}) {
    this.s = s;
    this.panelKind = null;
    this.isFull = false;
    this.builders = {};
    this.openPanelHooks = {};
    this.buttons = {};
    this.routeText = h('span', { 'aria-live': 'polite' });
    this.latency = h('span', { class: 'tool-latency', hidden: true });
    this.routeDot = h('span', { class: 'dot', 'aria-hidden': 'true' });
    this.routeSpinner = h('span', { 'aria-hidden': 'true', hidden: true }, spinner());
    this.routeArrow = svg(ICONS.chevron);
    this.routeArrow.setAttribute('hidden', '');
    this.routeButton = toolButton({
      class: 'picker', disabled: true, 'aria-expanded': 'false',
      'aria-controls': 'connection-details', onclick: () => s.link.status.state === 'failed' ? s.link.retry() : this.togglePanel('connection'),
    }, this.routeDot, this.routeSpinner, this.routeText, this.latency, this.routeArrow);
    this.inputStatus = h('span', { class: 'tag tool-sending', role: 'status', 'data-terminal-sending': true, hidden: true }, t('terminal.sending'));
    this.panels = h('div', { class: 'panels' });
    this.fullBtn = toolButton({ 'aria-pressed': 'false', onclick: () => this.toggleFullscreen() }, t('tb.full'));
    this.layoutSwitch = toolButton({ class: 'icon', 'data-layout-switch': '', onclick: () => this.layout.flip() });
    this.end = h('button', { class: 'btn primary compact tool end', type: 'button', onclick: () => s.confirmLeave() }, t('tb.disconnect'));
    const nameText = h('span', { class: 'tool-name-text', title: s.device.name }, s.device.name);
    this.nameMeasure = h('span', { class: 'tool-name-measure', 'aria-hidden': 'true' });
    this.name = h('div', { class: 'tool-name' }, svg(computerIcon(s.device)), nameText, this.nameMeasure);
    const letters = [...new Intl.Segmenter().segment(s.device.name)].map(({ segment }) => segment);
    this.namePrefix = (count) => letters.length <= count ? s.device.name : letters.slice(0, count).join('') + '…';
    this.aiText = h('span', { class: 'text' });
    this.aiCaptionName = h('span');
    this.aiCaption = h('span', { class: 'tag accent tool-ai-caption', hidden: true }, h('span', { class: 'dot accent', 'aria-hidden': 'true' }),
      this.aiCaptionName);
    this.aiLine = h('div', { class: 'tool-ai', role: 'status', hidden: true }, h('span', { class: 'dot accent', 'aria-hidden': 'true' }), this.aiText);
    this.remoteButtons = Object.values(buttons).filter(Boolean);
    this.tools = { ...buttons, picture, view, full: this.fullBtn, layout: this.layoutSwitch, end: this.end };
    this.divider = captionDivider();
    this.drag = dragSpace();
    this.toolsDrag = dragSpace();
    this.main = h('div', { class: 'title-row tool-main' });
    this.second = h('div', { class: 'title-row tool-main tool-second', hidden: true });
    this.caption = windowTitle(this.main);
    this.moreMark = h('span', { class: 'dot accent', hidden: true, 'aria-hidden': 'true' });
    this.moreButton = toolButton({ class: 'icon tool-more', 'aria-label': t('tb.more'), 'data-keyboard-focus': '' }, svg(ICONS.more), this.moreMark);
    this.overflow = dropdown('session-tools', this.moreButton, (item) => this.overflowItems(item),
      { floating: 'top-layer', keyboard: true });
    this.overflow.el.hidden = true;
    this.el = h('div', { class: 'toolbar' }, this.caption, this.second, this.aiLine, this.inputStatus);
    // The tab that brings the bar down is always in sight: it says who controls it too.
    this.tabMark = h('span', { class: 'tab-ai', hidden: true });
    this.bar = new FloatingBar({ el: this.el, mark: this.tabMark, panelOpen: () => !!this.panelKind,
      pinned: () => this.s.content.filesVisible || !this.inputStatus.hidden, onShow: () => this.fit() });
    this.tab = this.bar.tab;
    // Who works here now, to say when that changes. The bar itself names those already here at the start.
    this.aiSessions = null;
  }

  get visible() {
    return this.docked || this.bar.visible || this.s.root?.classList.contains('files-session');
  }

  // The device list changed: show who is using this computer.
  showAi(device) {
    const text = aiUsing(device);
    const sessions = aiSessions(device);
    const name = aiNames(sessions, t);
    const title = allAiNames(sessions);
    this.aiText.textContent = name ? t(sessions.length === 1 ? 'tb.aiAlso' : 'tb.aiAlsoMany', { name }) : '';
    this.aiText.title = title;
    this.aiLine.hidden = !name;
    this.aiCaption.hidden = !name;
    this.aiCaptionLabel = name ? t('tb.aiName', { name }) : '';
    this.aiCaption.title = title;
    if (this.visible) this.fit();
    this.tabMark.textContent = text;
    this.tabMark.title = title;
    this.tabMark.hidden = !text;
    this.tab.classList.toggle('ai', !!text);
    this.tab.setAttribute('aria-label', text ? `${t('tb.showToolbar')} · ${text}` : t('tb.showToolbar'));
    const remaining = (this.aiSessions ?? sessions).slice();
    const started = [];
    for (const session of sessions) {
      const index = remaining.findIndex(({ name, since }) => name === session.name && since === session.since);
      if (index < 0) started.push(session);
      else remaining.splice(index, 1);
    }
    for (const { name } of remaining) this.s.note(t('tb.aiStopped', { name }), 5000);
    for (const { name } of started) this.s.note(t('tb.aiStarted', { name }), 5000);
    this.aiSessions = sessions;
  }

  bind() {
    const stage = this.s.stage;
    const signal = (this.lifetime = new AbortController()).signal;
    this.layout = windowLayout(this.s.root, 'deskway.session.layout', {
      returning: performance.getEntriesByType('navigation')[0]?.type === 'reload',
      change: () => { labelLayoutSwitch(this.layoutSwitch, this.layout.get()); this.fit(); },
    });
    labelLayoutSwitch(this.layoutSwitch, this.layout.get());
    followCaptionFocus(this.el, signal);
    this.dock();
    const shape = matchMedia('(orientation: portrait)');
    shape.addEventListener('change', () => this.fit(), { signal });
    windowControlsOverlay.addEventListener('change', () => this.dock(), { signal });
    watchRows([this.main, this.second], () => this.fit(), signal);
    const changes = new MutationObserver(() => this.fit());
    for (const button of Object.values(this.tools).filter(Boolean)) {
      changes.observe(button, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['hidden', 'class', 'disabled', 'aria-label', 'aria-pressed', 'aria-expanded'] });
    }
    signal.addEventListener('abort', () => changes.disconnect(), { once: true });
    stage.addEventListener('pointerdown', () => {
      if (this.bar.visible) this.hide();
      // A floating panel closes when the screen is used.
      this.closePanel(this.s.stage);
    });
    this.onKey = (e) => {
      if (e.key !== 'Escape' || this.panelKind !== 'connection') return;
      e.preventDefault();
      e.stopPropagation();
      this.closePanel(this.routeButton);
    };
    this.s.root.addEventListener('keydown', this.onKey, true);
    this.onFullscreenChange = () => this.syncFullscreen();
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
  }

  setRemoteAvailable(ready) {
    for (const button of this.remoteButtons) button.disabled = !ready;
    if (this.buttons[this.panelKind]?.disabled) this.closePanel(this.s.stage);
  }

  // A panel opened by `button`, its contents made by `build()` each time it opens.
  addPanel(kind, button, build, onOpen) {
    this.openPanelHooks[kind] = onOpen;
    this.buttons[kind] = button;
    this.builders[kind] = build;
  }

  togglePanel(kind) {
    const button = this.buttons[kind];
    if (!button || button.disabled) return;
    if (this.panelKind === kind) {
      this.closePanel(kind === 'connection' ? null : this.s.stage);
      return;
    }
    this.closePanel();
    this.panelKind = kind;
    this.panelExpanded(kind, true);
    this.placePanels();
    this.openPanelHooks[kind]?.();
    this.panels.append(this.builders[kind]());
  }

  closePanel(focus) {
    if (!this.panelKind) return;
    this.hideSoon(1500);
    this.panelExpanded(this.panelKind, false);
    this.panels.replaceChildren();
    this.panelKind = null;
    if (focus?.hasAttribute('data-no-room')) focus = this.moreButton;
    focus?.focus({ preventScroll: true });
  }

  panelExpanded(kind, open) {
    const button = this.buttons[kind];
    button.setAttribute(button.hasAttribute('aria-expanded') ? 'aria-expanded' : 'aria-pressed', String(open));
  }

  // Draws an open panel again, with what changed.
  refreshPanel(kind) {
    if (this.panelKind !== kind) return;
    const panel = this.builders[kind]();
    if (panel !== this.panels.firstElementChild) this.panels.replaceChildren(panel);
  }

  // Panels and notices share the toolbar's bottom at its shown position.
  placePanels() {
    this.s.root?.style.setProperty('--toolbar-bottom', `${this.el.offsetTop + this.el.offsetHeight}px`);
  }

  show() { this.docked ? this.fit() : this.bar.show(); }
  hide() { if (!this.docked) this.bar.hide(); }
  hideSoon(ms) { if (!this.docked) this.bar.hideSoon(ms); }

  dock() {
    const wasDocked = this.docked;
    this.docked = windowControlsOverlay.matches && !this.isFull;
    this.s.root.toggleAttribute('data-window-title', this.docked);
    this.caption.classList.toggle('window-caption', this.docked);
    this.caption.classList.toggle('caption-drag', this.docked);
    this.second.classList.toggle('caption-drag', this.docked);
    this.aiLine.toggleAttribute('data-no-room', this.docked);
    for (const button of [this.routeButton, ...Object.values(this.tools)]) {
      button?.toggleAttribute('data-keyboard-focus', this.docked);
    }
    this.end.classList.toggle('primary', !this.docked);
    const focused = document.activeElement === this.tab && this.docked;
    this.tab.hidden = this.docked;
    if (focused) this.s.stage.focus({ preventScroll: true });
    this.fit();
    if (!this.docked && ((wasDocked && !this.isFull) || this.panelKind || !this.inputStatus.hidden || this.el.contains(document.activeElement))) this.show();
    this.s.layout?.();
  }

  overflowItems(item) {
    return this.folded.map((name) => {
      const button = this.tools[name];
      const copy = button.cloneNode(true);
      const marks = [...copy.querySelectorAll('.dot, .tool-badge, .tool-count')];
      for (const mark of marks) mark.remove();
      const label = name === 'layout' ? button.getAttribute('aria-label') : copy.textContent.trim();
      const state = button.getAttribute('aria-pressed') ?? button.getAttribute('aria-expanded');
      const entry = item(label, () => {
        this.moreButton.focus({ preventScroll: true });
        const previous = this.panelKind;
        button.click();
        if (this.panelKind && this.panelKind !== previous && document.activeElement === this.moreButton) {
          const focus = this.panels.querySelector('button:not(:disabled), input:not(:disabled)');
          focus?.focus({ preventScroll: true });
        }
      }, { disabled: button.disabled, pressed: state === null ? null : state === 'true',
        danger: name === 'end', hint: marks.length ? h('span', { class: 'menu-hint tool-marks' }, marks) : null });
      entry.dataset.toolAction = name;
      return entry;
    });
  }

  fit() {
    const layout = this.docked ? this.layout.get() : (this.isFull && this.fullLayout) || orientation();
    const portrait = layout === 'portrait';
    const floatingPortrait = portrait && !this.docked;
    fold(this.aiCaption, !this.docked);
    const focused = document.activeElement;
    const { tools, moreButton, overflow } = this;
    const toolStrip = [tools.screen, tools.touch, tools.mouse, tools.keyboard, tools.pointer, tools.clipboard, tools.sound];
    const rowTools = floatingPortrait ? [tools.view, ...toolStrip, tools.full, overflow.el]
      : [this.routeButton, tools.view, portrait ? this.toolsDrag : this.drag,
        tools.picture, ...toolStrip, overflow.el, tools.layout, tools.full, tools.end];
    tools.layout.toggleAttribute('hidden', !this.docked);
    this.second.toggleAttribute('hidden', !portrait);
    this.el.classList.toggle('stacked', portrait);
    syncChildLists([
      [this.main, [this.name, this.aiCaption, ...(floatingPortrait ? [this.drag, this.routeButton, tools.picture, tools.end]
        : portrait ? [this.drag] : [this.divider, ...rowTools])]],
      [this.second, portrait ? rowTools : []],
    ]);
    const folded = [];
    overflow.el.hidden = true;
    const compactRoute = (hide) => {
      fold(this.routeText, hide);
      fold(this.routeArrow, hide);
      this.routeButton.toggleAttribute('data-dot-only', hide);
    };
    const latency = (hide) => fold(this.latency, hide);
    const aiLabel = (hide) => setText(this.aiCaptionName, hide ? 'AI' : this.aiCaptionLabel);
    const aiDot = (hide) => fold(this.aiCaptionName, hide);
    const shortName = (count) => (short) => {
      this.name.toggleAttribute('data-short-name', short);
      if (short) {
        setText(this.nameMeasure, this.namePrefix(count));
        // The ellipsis needs a whole pixel of room at the glyph boundary.
        const width = Math.ceil(this.nameMeasure.getBoundingClientRect().width) + 1;
        this.name.style.setProperty('--tool-name-min', `${width}px`);
      }
    };
    const hideTool = (name) => (hide) => {
      const tool = tools[name];
      fold(tool, false);
      if (hide && tool?.getClientRects().length) {
        fold(tool, true);
        folded.push(name);
        overflow.el.hidden = false;
      }
    };
    if (floatingPortrait) {
      fitRow(this.main, [latency, compactRoute, shortName(6), hideTool('picture'), shortName(4)]);
      const fullFirst = this.isFull || standalone();
      const order = ['sound', 'screen', 'pointer', ...(fullFirst ? [] : ['full']), 'clipboard', 'mouse', 'touch', 'keyboard'];
      fitRow(this.second, [...(fullFirst ? ['full'] : []), ...order].map(hideTool));
    } else {
      const leading = [latency, ...['picture', 'sound', 'screen', 'touch', 'mouse', 'pointer', 'keyboard', 'clipboard', 'full'].map(hideTool)];
      const trailing = ['end', 'view', 'layout'].map(hideTool);
      if (portrait) {
        fitRow(this.main, [aiLabel, aiDot, shortName(4)]);
        fitRow(this.second, [...leading, compactRoute, ...trailing]);
      } else {
        fitRow(this.main, [...leading, aiLabel, compactRoute, ...trailing, aiDot, shortName(4)]);
      }
    }
    this.folded = folded;
    this.moreMark.hidden = !folded.includes('clipboard') || !tools.clipboard?.querySelector('.tool-badge');
    const entries = folded.map((name) => [name, tools[name].innerHTML, tools[name].disabled,
      tools[name].getAttribute('aria-label'), tools[name].getAttribute('aria-pressed'), tools[name].getAttribute('aria-expanded')]);
    const signature = JSON.stringify(entries);
    if (signature !== this.overflowState) {
      this.overflowState = signature;
      overflow.refresh();
    }
    const foldedFocus = Object.values(tools).includes(focused) && focused.hasAttribute('data-no-room');
    if (foldedFocus || (focused === moreButton && !overflow.el.hidden && document.activeElement !== focused)) {
      moreButton.focus({ preventScroll: true });
    } else if (focused?.dataset.toolAction && document.activeElement !== focused) {
      const action = focused.dataset.toolAction;
      const entry = !overflow.el.hidden && overflow.el.querySelector(`.menu:not([hidden]) [data-tool-action="${action}"]`);
      const target = entry || (folded.includes(action) ? moreButton : tools[action]);
      (target?.getClientRects().length ? target : this.s.stage).focus({ preventScroll: true });
    } else if (focused === tools.layout && tools.layout.hidden) {
      this.s.stage.focus({ preventScroll: true });
    }
    this.placePanels();
  }

  setTerminalSending(sending) {
    if (this.inputStatus.hidden === !sending) return;
    this.inputStatus.hidden = !sending;
    if (sending) this.show();
    else if (this.visible) {
      this.fit();
      this.hideSoon(800);
    }
  }

  route(status) {
    const details = status.state === 'ready';
    const retry = status.state === 'failed';
    const label = details && status.route ? t(`route.${status.route}`) : computerState(status, this.s.device);
    const text = details ? latencyText(status) : '';
    const latency = text ? `· ${text}` : '';
    this.latency.toggleAttribute('hidden', !latency);
    setText(this.latency, latency);
    setText(this.routeText, label);
    if (!details && this.panelKind === 'connection') this.closePanel(this.s.stage);
    this.routeSpinner.hidden = !busy(status);
    this.routeDot.hidden = busy(status);
    this.routeDot.className = `dot ${status.stale ? '' : details ? 'ok' : retry || status.state === 'blocked' ? 'warn' : ''}`;
    this.routeButton.disabled = !(details || retry);
    this.routeArrow.toggleAttribute('hidden', !details);
    this.routeButton.setAttribute('aria-label', details ? t('connectionDetails.open', { route: label }) : label);
    if (this.visible) this.fit();
  }

  async toggleFullscreen() {
    const root = this.s.root;
    if (this.isFull) {
      this.isFull = false;
      if (document.fullscreenElement === root) await document.exitFullscreen().catch(() => {});
      if (!this.s.closed) this.applyFull();
      return;
    }
    this.fullLayout = this.docked ? this.layout.get() : null;
    this.isFull = true;
    // Browsers without element full screen, like Safari on iPhone, still get the toolbar out of the way.
    if (root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      if (this.s.closed) return;
      // Sends Esc and system shortcuts to the remote computer. Holding Esc still exits.
      if (document.fullscreenElement === root && navigator.keyboard && navigator.keyboard.lock) {
        navigator.keyboard.lock().catch(() => {});
      }
    }
    this.applyFull();
  }

  // Leaving full screen from the browser itself, for example by holding Esc.
  syncFullscreen() {
    if (!document.fullscreenElement && this.isFull) {
      this.isFull = false;
      this.applyFull();
    }
  }

  applyFull() {
    const root = this.s.root;
    // Dialogs (the question before disconnecting) show over the session in full screen.
    if (this.isFull && document.fullscreenElement === root) root.append($dialogs);
    else if ($dialogs.parentElement !== document.body) document.body.append($dialogs);
    this.fullBtn.textContent = this.isFull ? t('tb.exitFull') : t('tb.full');
    this.fullBtn.setAttribute('aria-pressed', this.isFull ? 'true' : 'false');
    if (this.panelKind === 'connection') this.closePanel();
    if (this.inputStatus.hidden) this.bar.hide({ force: true });
    this.s.stage.focus();
    this.dock();
    if (!this.isFull && navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
  }

  destroy() {
    const root = this.s.root;
    this.bar.destroy();
    this.lifetime?.abort();
    this.overflow.close();
    root.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    // The detail page replaces this root and may immediately open a dialog.
    if ($dialogs.parentElement === root) document.body.append($dialogs);
    if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
    if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
  }
}
