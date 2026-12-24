// The desktop's toolbar, display tabs and panels stay with the picture in every layout.
import { $dialogs } from '../../core/page-roots.js';
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { aiNames, allAiNames } from '../../ui/ai-names.js';
import { aiSessionsMenu } from '../../ui/ai-sessions.js';
import { FloatingBar } from '../../ui/floating-bar.js';
import { latency, linkMark } from '../../ui/computer-status.js';
import { toast } from '../../ui/toast.js';

// How a device's own keys look (models/device-kind.js, systemKeys).
const SYSTEM_KEYS = { BrowserBack: [ICONS.navBack, 'tb.back'], BrowserHome: [ICONS.navHome, 'tb.home'], LaunchApp1: [ICONS.navRecents, 'tb.recents'] };

export class DesktopBar {
  constructor({ deviceId, screen, stage, end }) {
    Object.assign(this, { screen, stage, isFull: false, panelKind: null, builders: {}, buttons: {} });
    this.panels = h('div', { class: 'panels' });
    this.full = toolButton({ icon: ICONS.fullScreen, label: 'tb.full', 'aria-pressed': 'false', onclick: () => this.toggleFullscreen() });
    this.end = end && toolButton({ icon: ICONS.disconnect, label: 'tb.disconnect', onclick: () => {
      if (this.isFull) this.applyFull(false);
      end();
    } });
    this.tabsEl = h('div', { class: 'display-tabs', role: 'tablist' });
    // Always in its place, dim while no AI client is at work: one that comes or goes moves no other control.
    this.ai = toolButton({ icon: ICONS.ai, class: 'desktop-ai on-dark', label: 'tb.aiNone', disabled: true });
    this.aiMenu = aiSessionsMenu(`desktop-ai:${deviceId}`, this.ai, { device: deviceId, sessions: () => this.aiSessions });
    this.tabs = keyedViews((id) => h('button', { type: 'button', class: 'display-tab', role: 'tab', 'data-keyboard-focus': true, onclick: () => this.displays.choose(id) }));
    this.lifetime = new AbortController();
    const { signal } = this.lifetime;
    stage.addEventListener('pointerdown', () => this.closePanel(stage), { signal });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.isFull) this.applyFull(false); }, { signal });
  }

  // `keys`: the codes of the device's own keys, none for a computer; `press(code)` presses one.
  // `tools`: opens the panel of the tools beside such a screen (tools/device/panel.js).
  use({ displays, buttons, picture, keys, press, tools }) {
    this.displays = displays;
    const phone = keys.map((code) => {
      const [icon, label] = SYSTEM_KEYS[code];
      return toolButton({ icon, label, 'data-phone-key': code, onclick: () => press(code) });
    });
    this.remote = [picture, ...Object.values(buttons), ...phone].filter(Boolean);
    const input = [buttons.touch, buttons.mouse].filter(Boolean);
    const hands = [buttons.keyboard, buttons.clipboard].filter(Boolean);
    const actions = [picture, buttons.sound, tools, this.full, this.end].filter(Boolean);
    for (const button of input) button.classList.add('seg');
    for (const button of [...input, ...phone, ...hands, ...actions]) button.classList.add('on-dark');
    this.mark = linkMark();
    this.connection = h('span', { class: 'desktop-connection' });
    this.el = h('div', { class: 'toolbar' }, h('div', {}, ...input), h('div', { class: 'phone-keys' }, ...phone), h('div', {}, ...hands),
      h('div', {}, this.connection, ...actions), this.tabsEl, this.aiMenu.el);
    // Only changes of mode need an explanation beyond the visible controls.
    for (const button of [buttons.touch, picture]) {
      button?.addEventListener('click', () => requestAnimationFrame(() => {
        toast(t('tb.saidSwitched', { name: button.dataset.tip }), button === picture ? 1500 : 2000);
      }));
    }
  }

  showStatus(status, device) {
    const signal = latency(status, device.id, this.connection.firstElementChild, true, undefined, this.mark);
    if (!signal) this.mark.update(status, device);
    syncChildren(this.connection, [signal ?? this.mark.el]);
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
    const before = this.aiSessions;
    this.aiSessions = sessions;
    this.ai.disabled = !sessions.length;
    const none = () => t('tb.aiNone');
    nameTool(this.ai, () => sessions.length ? t('tb.aiName', { name: aiNames(sessions, t) }) : none(), () => allAiNames(sessions) || none());
    if (sessions.length) this.aiMenu.refresh();
    else this.aiMenu.close();
    if (!before) return;
    const named = (list) => new Set(list.map(({ name }) => name));
    const was = named(before), now = named(sessions);
    for (const { name } of before) if (!now.has(name)) note(t('tb.aiStopped', { name }), 2000);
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
