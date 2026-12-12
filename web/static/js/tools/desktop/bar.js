// The desktop's part of the workspace's bar: its displays as tabs, its actions, and the panels that open under them.
// The desktop's own parts (views/session) speak to it as their toolbar.
import { $dialogs } from '../../core/page-roots.js';
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { aiNames, allAiNames } from '../../ui/ai-names.js';
import { FloatingBar } from '../../ui/floating-bar.js';
import { toast } from '../../ui/toast.js';

export class DesktopBar {
  // `root` is the workspace (its layout); `screen()` the desktop's own part, what goes full screen: the picture alone, its
  // actions in the strip over it, sliding away and back by a tab. `changed` asks the workspace to lay the bar out again.
  // `moveOut`, where windows can be opened, moves the desktop to a window of its own. `shot()` → { label, run } or
  // nothing: a screenshot sent to the terminal in sight. `end()` ends this desktop here: its desk is given up and the
  // place goes back to what it showed before (the screens, or the layer closes); terminals and files go on.
  // `layered`: in the workspace's layer, which has no bar of the workspace for the actions.
  constructor({ root, screen, stage, changed, moveOut, shot, end, layered = false }) {
    Object.assign(this, { root, screen, stage, changed, layered, docked: true, isFull: false, panelKind: null, builders: {}, buttons: {} });
    this.panels = h('div', { class: 'panels' });
    this.full = toolButton({ icon: ICONS.fullScreen, label: t('tb.full'), 'aria-pressed': 'false', onclick: () => this.toggleFullscreen() });
    this.window = moveOut && toolButton({ icon: ICONS.ownWindow, label: t('tb.ownWindow'), onclick: moveOut });
    this.shot = shot;
    this.shotButton = shot && toolButton({ icon: ICONS.picture, label: t('tb.screenshot'), onclick: () => this.shot()?.run() });
    this.end = end && toolButton({ icon: ICONS.unlink, label: t('tb.disconnect'), onclick: () => {
      if (this.isFull) this.applyFull(false);
      toast(t('tb.saidDisconnected'));
      end();
    } });
    this.tabsEl = h('div', { class: 'display-tabs', role: 'tablist' });
    this.aiName = h('span');
    this.ai = h('span', { class: 'tag accent desktop-ai', hidden: true }, h('span', { class: 'dot accent', 'aria-hidden': 'true' }), this.aiName);
    this.middle = h('div', { class: 'desktop-middle' }, this.ai, this.tabsEl);
    this.tabs = keyedViews((id) => h('button', { type: 'button', class: 'display-tab', role: 'tab', 'data-keyboard-focus': true, onclick: () => this.displays.choose(id) }));
    this.lifetime = new AbortController();
    const { signal } = this.lifetime;
    stage.addEventListener('pointerdown', () => this.closePanel(stage), { signal });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.isFull) this.applyFull(false); }, { signal });
  }

  // The actions in the order of the bar; the ones folded into ⋯ first come last.
  use({ displays, buttons, picture }) {
    this.displays = displays;
    this.remote = [picture, ...Object.values(buttons)].filter(Boolean);
    this.input = [buttons.touch, buttons.mouse].filter(Boolean);
    this.hands = [buttons.clipboard, buttons.keyboard];
    this.actions = [picture, ...this.input, buttons.keyboard, buttons.clipboard, buttons.sound, this.full, this.window, this.end].filter(Boolean);
    this.picture = picture;
    this.more = [buttons.pointer, this.shotButton].filter(Boolean);
    // Every press says what it did, as a toast over the picture: someone new to the bar learns it by using it.
    for (const [kind, button] of Object.entries({ ...buttons, picture, full: this.full, window: this.window })) {
      button?.addEventListener('click', () => requestAnimationFrame(() => { const text = this.said(kind, button); if (text) toast(text); }));
    }
    // Where the workspace's bar cannot hold them (portrait, the layer): all of them in one strip above the picture.
    this.strip = h('div', { class: 'desktop-strip' });
  }

  // What a press of the bar did, read from the button after it: its pressed state, or its mode in its tip.
  said(kind, button) {
    const on = button.getAttribute('aria-pressed') === 'true';
    switch (kind) {
      case 'full': return t(this.isFull ? 'tb.saidFull' : 'tb.saidUnfull');
      case 'picture': case 'touch': return t('tb.saidSwitched', { name: button.dataset.tip });
      case 'pointer': return t(on ? 'tb.saidLocked' : 'tb.saidUnlocked');
      case 'sound': return t(button.getAttribute('aria-label') === t('tb.soundOff') ? 'tb.saidSoundOff' : 'tb.saidSoundOn');
      case 'window': return t('tb.saidOwnWindow');
      default: {
        const name = { mouse: t('pad.label'), keyboard: t('tb.keyboard'), clipboard: t('clip.name'), screen: t('tb.screen') }[kind];
        return name && t(on ? 'tb.saidOpened' : 'tb.saidClosed', { name });
      }
    }
  }

  // Named for the terminal it goes to, when ⋯ opens; hidden while there is none.
  nameShot() {
    if (!this.shotButton) return;
    const target = this.shot();
    this.shotButton.hidden = !target;
    if (target) nameTool(this.shotButton, target.label);
  }

  // Whether the actions stand in the strip above the picture: in portrait, in the layer and in full screen.
  get stripped() { return this.layered || this.isFull || this.root.dataset.layout === 'portrait'; }

  // The controls the workspace's bar shows now: none when the strip holds them all, at the top where no keyboard covers
  // them. The ways of touching are one set of choices, then the hands (keyboard, clipboard), then the rest, then the
  // displays; on the strip's dark every button takes the dark's look.
  placed() {
    const stripped = this.stripped, rest = [this.picture, ...this.actions, ...this.more]
      .filter((button) => button && !this.input.includes(button) && !this.hands.includes(button));
    this.nameShot();
    // Placed again only when that changes: a button moved in the document would lose the focus.
    if (stripped === this.wasStripped) return stripped ? [] : this.actions;
    this.wasStripped = stripped;
    for (const button of this.input) button.classList.toggle('seg', stripped);
    for (const button of [...this.input, ...this.hands, ...rest]) button?.classList.toggle('on-dark', stripped);
    if (stripped) {
      this.strip.replaceChildren(h('div', { class: 'desktop-strip-set' }, ...this.input), h('div', {}, ...this.hands),
        h('div', {}, ...new Set(rest)), this.tabsEl);
      return [];
    }
    this.strip.replaceChildren();
    this.middle.append(this.tabsEl);
    return this.actions;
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
    this.changed();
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
    this.changed();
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

  async toggleFullscreen() {
    const root = this.screen();
    if (this.isFull) {
      if (document.fullscreenElement === root) await document.exitFullscreen().catch(() => {});
      if (this.isFull) this.applyFull(false);
      return;
    }
    this.applyFull(true);
    // Browsers without element full screen, like Safari on iPhone, still give the picture the whole page.
    if (!root.requestFullscreen) return;
    await root.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    // Sends Esc and system shortcuts to the computer. Holding Esc still leaves.
    if (document.fullscreenElement === root) navigator.keyboard?.lock?.().catch(() => {});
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
    this.floating = full ? new FloatingBar({ el: this.strip, mark: svg(ICONS.chevron), panelOpen: () => !!this.panelKind }) : undefined;
    this.strip.classList.remove('shown');
    if (full) { this.strip.after(this.floating.tab); this.floating.show(); }
    nameTool(this.full, t(full ? 'tb.exitFull' : 'tb.full'));
    this.full.setAttribute('aria-pressed', String(full));
    this.closePanel();
    this.stage.focus({ preventScroll: true });
    this.changed();
  }

  destroy() {
    this.lifetime.abort();
    this.floating?.destroy();
    if (this.isFull) {
      if (document.fullscreenElement === this.root) document.exitFullscreen().catch(() => {});
      this.applyFull(false);
    }
    this.panels.remove();
  }
}
