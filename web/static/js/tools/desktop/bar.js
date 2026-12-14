// The desktop's toolbar, display tabs and panels stay with the picture in every layout.
import { $dialogs } from '../../core/page-roots.js';
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { aiNames, allAiNames } from '../../ui/ai-names.js';
import { FloatingBar } from '../../ui/floating-bar.js';
import { latency, linkMark } from '../../ui/computer-status.js';
import { toast } from '../../ui/toast.js';

export class DesktopBar {
  constructor({ screen, stage, end }) {
    Object.assign(this, { screen, stage, isFull: false, panelKind: null, builders: {}, buttons: {} });
    this.panels = h('div', { class: 'panels' });
    this.full = toolButton({ icon: ICONS.fullScreen, label: 'tb.full', 'aria-pressed': 'false', onclick: () => this.toggleFullscreen() });
    this.end = end && toolButton({ icon: ICONS.disconnect, label: 'tb.disconnect', onclick: () => {
      if (this.isFull) this.applyFull(false);
      end();
      toast(t('tb.saidDisconnected'));
    } });
    this.tabsEl = h('div', { class: 'display-tabs', role: 'tablist' });
    this.aiName = h('span');
    this.ai = h('span', { class: 'tag accent desktop-ai', hidden: true }, h('span', { class: 'dot accent', 'aria-hidden': 'true' }), this.aiName);
    this.tabs = keyedViews((id) => h('button', { type: 'button', class: 'display-tab', role: 'tab', 'data-keyboard-focus': true, onclick: () => this.displays.choose(id) }));
    this.lifetime = new AbortController();
    const { signal } = this.lifetime;
    stage.addEventListener('pointerdown', () => this.closePanel(stage), { signal });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.isFull) this.applyFull(false); }, { signal });
  }

  use({ displays, buttons, picture }) {
    this.displays = displays;
    this.remote = [picture, ...Object.values(buttons)].filter(Boolean);
    const input = [buttons.touch, buttons.mouse].filter(Boolean);
    const hands = [buttons.keyboard, buttons.clipboard].filter(Boolean);
    const actions = [picture, buttons.sound, this.full, this.end].filter(Boolean);
    for (const button of input) button.classList.add('seg');
    for (const button of [...input, ...hands, ...actions]) button.classList.add('on-dark');
    this.mark = linkMark();
    this.connection = h('span', { class: 'desktop-connection' });
    this.el = h('div', { class: 'toolbar' }, h('div', {}, ...input), h('div', {}, ...hands),
      h('div', {}, this.connection, ...actions), this.tabsEl, this.ai);
    // Every press says what it did, as a toast over the picture: someone new to the bar learns it by using it.
    for (const [kind, button] of Object.entries({ ...buttons, picture })) {
      button?.addEventListener('click', () => requestAnimationFrame(() => { const text = this.said(kind, button); if (text) toast(text); }));
    }
  }

  showStatus(status, device) {
    const signal = latency(status, device.id, this.connection.firstElementChild, true, undefined, this.mark);
    if (!signal) this.mark.update(status, device);
    syncChildren(this.connection, [signal ?? this.mark.el]);
  }

  // What a press of the bar did, read from the button after it: its pressed state, or its mode in its tip.
  said(kind, button) {
    const on = button.getAttribute('aria-pressed') === 'true';
    switch (kind) {
      case 'picture': case 'touch': return t('tb.saidSwitched', { name: button.dataset.tip });
      case 'sound': return t(button.getAttribute('aria-label') === t('tb.soundOff') ? 'tb.saidSoundOff' : 'tb.saidSoundOn');
      default: {
        const name = { mouse: t('pad.label'), keyboard: t('tb.keyboard'), clipboard: t('clip.name'), screen: t('tb.screen') }[kind];
        return name && t(on ? 'tb.saidOpened' : 'tb.saidClosed', { name });
      }
    }
  }

  setRemoteAvailable(ready) {
    for (const button of this.remote) button.disabled = !ready;
    if (this.buttons[this.panelKind]?.disabled) this.closePanel(this.stage);
  }

  drawDisplays() {
    const choices = this.displays.choices();
    const shown = choices.length > 1 ? choices : [];
    const views = this.tabs(shown.map(({ id }) => id));
    syncChildren(this.tabsEl, shown.map(({ id, name, current, size }) => {
      const tab = views.get(id);
      setText(tab, name);
      setAttr(tab, 'aria-selected', current);
      setAttr(tab, 'data-tip', size);
      return tab;
    }));
  }

  // Which AI clients control this computer now, and a note when one starts or stops.
  showAi(sessions, note) {
    const name = aiNames(sessions, t);
    this.ai.hidden = !name;
    setText(this.aiName, name ? t('tb.aiName', { name }) : '');
    setAttr(this.ai, 'title', allAiNames(sessions) || null);
    const before = this.aiSessions;
    this.aiSessions = sessions;
    if (!before) return;
    const named = (list) => new Set(list.map(({ name }) => name));
    const was = named(before), now = named(sessions);
    for (const { name } of before) if (!now.has(name)) note(t('tb.aiStopped', { name }), 5000);
    for (const { name } of sessions) if (!was.has(name)) note(t('tb.aiStarted', { name }), 5000);
  }

  addPanel(kind, button, build) {
    this.buttons[kind] = button;
    this.builders[kind] = build;
  }

  togglePanel(kind) {
    const button = this.buttons[kind];
    if (!button || button.disabled) return;
    const open = this.panelKind !== kind;
    this.closePanel(open ? undefined : this.stage);
    if (!open) return;
    this.panelKind = kind;
    button.setAttribute('aria-pressed', 'true');
    this.panels.append(this.builders[kind]());
  }

  closePanel(focus) {
    if (!this.panelKind) return;
    this.buttons[this.panelKind].setAttribute('aria-pressed', 'false');
    this.panels.replaceChildren();
    this.panelKind = null;
    focus?.focus({ preventScroll: true });
  }

  refreshPanel(kind) {
    if (kind === 'displays') this.drawDisplays();
    else if (this.panelKind === kind) this.panels.replaceChildren(this.builders[kind]());
  }

  // Only full screen has a reveal tab and a hide timer.
  show() { this.floating?.show(); }
  hide() { this.floating?.hide(); }

  async toggleFullscreen() {
    const root = this.screen();
    if (this.isFull) {
      if (document.fullscreenElement === root) {
        try { await document.exitFullscreen(); }
        catch { toast(t('tb.fullFailed')); return; }
      }
      if (this.isFull) this.applyFull(false);
      toast(t('tb.saidUnfull'));
      return;
    }
    this.applyFull(true);
    // Browsers without element full screen, like Safari on iPhone, still give the picture the whole page.
    try { await root.requestFullscreen?.({ navigationUI: 'hide' }); }
    catch {
      if (this.isFull) this.applyFull(false);
      toast(t('tb.fullFailed'));
      return;
    }
    toast(t('tb.saidFull'));
    // Sends Esc and system shortcuts to the computer. Holding Esc still leaves.
    if (document.fullscreenElement === root) navigator.keyboard?.lock?.().catch(() => toast(t('tb.keysFailed')));
  }

  applyFull(full) {
    const screen = this.screen();
    this.isFull = full;
    screen.toggleAttribute('data-full', full);
    // Questions show over the picture in full screen.
    if (full) screen.append($dialogs);
    else {
      if ($dialogs.parentElement === screen) document.body.append($dialogs);
      navigator.keyboard?.unlock?.();
    }
    this.floating?.destroy();
    this.floating?.tab.remove();
    this.floating = full ? new FloatingBar({ el: this.el, mark: svg(ICONS.chevron), panelOpen: () => !!this.panelKind }) : undefined;
    this.el.classList.remove('shown');
    if (full) { this.el.after(this.floating.tab); this.floating.show(); }
    nameTool(this.full, full ? 'tb.exitFull' : 'tb.full');
    this.full.setAttribute('aria-pressed', String(full));
    this.closePanel();
    this.stage.focus({ preventScroll: true });
  }

  destroy() {
    this.lifetime.abort();
    this.floating?.destroy();
    if (this.isFull) {
      if (document.fullscreenElement === this.screen()) document.exitFullscreen().catch(() => {});
      this.applyFull(false);
    }
    this.panels.remove();
  }
}
