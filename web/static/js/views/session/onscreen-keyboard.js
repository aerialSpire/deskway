// The on-screen keyboard: a whole computer keyboard, drawn here. Every key is a real key: it
// goes down when the finger lands and up when it lifts, and several can be held at once (Ctrl
// and Shift with one hand, T with the other). Nothing goes through the phone's input method,
// which cannot send such combinations; “Input method” opens it only for typing words, through its
// text box (text-box.js, as every input method's text).
//
// The selected mode controls which keys are shown. The system input method needs a user
// gesture to open, so its mode can be selected before its text box receives focus.
//
// Public surface: button, keypad (null when neither keys nor bar are shown), mods (code -> 1 for the next key,
// 2 locked), usedMods(), typer, ime, toggle(open), setIme(on), noteHardwareKeyboard(),
// release(), layout(), setLayout(m) (the computer's key labels; until then, the labels of a US
// keyboard).
import { h, keepEvents, svg, visibleArea } from '../../dom.js';
import { ICONS } from '../../ui/controls.js';
import { store, buzz, HAS_MOUSE, HAS_TOUCH, orientation as viewportOrientation } from '../../env.js';
import { t } from '../../i18n.js';
import { Control } from '../../proto.js';
import { layoutLabel } from '../../session/input-messages.js';
import { KEYBOARD_ROWS } from '../../ui/keyboard-layout.js';
import { resetBox, textInput } from './text-box.js';
import { draggable, PortraitPanel } from '../../ui/floating.js';
import { keyboardArea } from '../../session/ime-viewport.js';
import { toolButton } from '../../ui/tool-button.js';
import { ComposeBox } from '../../ui/compose-box.js';
import { ImageSend } from './image-send.js';

const MOD_KEYS = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft']);
// Keys whose spoken name is a word (`kb.key.<code>`); the others are called by their label.
const KEY_NAMES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'PageUp', 'PageDown', 'Space', 'CapsLock', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight']);
const MAC_MODIFIERS = {
  ControlLeft: '⌃', ControlRight: '⌃', AltLeft: '⌥', AltRight: '⌥', MetaLeft: '⌘',
};
const QUICK_KEYS = [['Esc', 'Escape'], ['Tab', 'Tab'], ['Shift+Tab', 'Tab', null, 1.5, ['ShiftLeft']],
  ['Ctrl+C', 'KeyC', null, 1.3, ['ControlLeft']]];
const QUICK_MODIFIERS = [['Win', 'MetaLeft'], ['Alt', 'AltLeft'], ['Ctrl', 'ControlLeft'], ['Shift', 'ShiftLeft']];
const IME_SWITCH_MS = 800;

export class OnscreenKeyboard extends PortraitPanel {
  constructor({ stage, stack, root, deviceId, mac, keyboard, content, blocked, ready, layout, note, transfers, placeSurface, layoutOrientation }) {
    super();
    Object.assign(this, { stage, root, deviceId, mac, keyboard, content, blocked, ready, placeSurface, layoutOrientation, relayout: layout });
    this.keypad = null;
    this.expanded = false;
    this.mods = new Map();
    this.fingers = null;
    // The computer's layout ({labels, shift}), when it has said.
    this.hostLayout = null;
    // The mode in use; `imeShown` tracks whether the system keyboard is on screen.
    this.ime = false;
    this.imeShown = false;
    const target = () => content()?.keyboardInput;
    const orientation = () => this.orientation();
    this.textInput = textInput({ sink: () => keyboard().sink, mods: this.mods, usedMods: () => this.usedMods(), note });
    this.compose = new ComposeBox({ deviceId, target, orientation, layout,
      composeFocus: (focused) => this.composeFocus(focused), focusStage: () => stage.focus({ preventScroll: true }) });
    this.images = new ImageSend({ stage, stack, target, transfers, note, orientation });
    stage.append(this.compose.el, this.images.picker);
    this.images.bindDrop(this.compose.el);
    this.button = toolButton({ icon: ICONS.keyboard, label: t('tb.keyboard'), 'aria-pressed': 'false', onclick: () => this.toggle() });
    stage.addEventListener('click', (e) => {
      if (!blocked() && !e.target.closest('button, input, .compose-box') && this.ime && !this.imeStart && !this.pendingIme
          && !keyboard().sink.hasNativeSelection?.()) this.focusIme();
    });
  }

  get inputKey() { return `deskway.input.${this.deviceId}`; }

  toggle(open) {
    const wasOpen = this.expanded;
    this.showManually(open ?? !wasOpen);
    if (!wasOpen && this.ime && !this.blocked()) this.focusIme();
  }

  get canOpenByItself() {
    return !this.hardwareKeyboard && store.get('deskway.hwkbd') !== '1'
      && HAS_TOUCH && !HAS_MOUSE();
  }

  show(show) {
    const visible = !!this.content()?.keyboardSurface;
    const expanded = visible && show;
    if (expanded === this.expanded && visible === !!this.keypad) return false;

    if (this.expanded) {
      this.clearImeSwitch();
      this.blurIme();
      this.release();
      this.mods.clear();
      this.syncModifiers();
      this.preview.hidden = true;
      this.imeTip.hidden = true;
    }
    const mounting = visible && !this.keypad;
    if (mounting) {
      this.keypad = this.pad ??= this.build();
      this.keypad.toggleAttribute('inert', !this.ready());
      this.root().append(this.keypad);
    } else if (!visible) {
      this.keypad?.remove();
      this.keypad = null;
    }
    this.expanded = expanded;
    this.ime = expanded && (store.get(this.inputKey) ?? this.inputMode) === 'ime';
    if (this.keypad) {
      this.keypad.classList.toggle('collapsed', !expanded);
      const label = t(expanded ? 'kb.hide' : 'kb.expand');
      this.toggleKey.className = `btn on-dark icon compact ${expanded ? 'kb-hide' : 'kb-expand'}`;
      this.toggleKey.title = label;
      this.toggleKey.setAttribute('aria-label', label);
      if (expanded) this.bar.setAttribute('aria-label', t('kb.barLabel'));
      else this.bar.removeAttribute('aria-label');
    }
    this.button.setAttribute('aria-pressed', String(expanded));
    if (mounting) this.refreshActions();
    // The screen and the mouse panel make room for the keyboard.
    this.relayout();
    return true;
  }

  // A key pressed on a physical keyboard: this device has one. The on-screen keyboard, if it
  // came up by itself, goes away; next time it does not come up.
  noteHardwareKeyboard() {
    this.hardwareKeyboard = true;
    if (store.get('deskway.hwkbd') !== '1') store.set('deskway.hwkbd', '1');
    this.followWindow();
  }

  orientation() {
    if (this.layoutOrientation) return this.layoutOrientation();
    const before = this.composeStart ?? this.imeStart ?? this.pendingIme?.start;
    if (!before) return viewportOrientation();
    const { w, scale } = visibleArea();
    // The keyboard can shorten the window. A rotation also changes its unzoomed width.
    if (Math.abs(w * scale - before.w * before.scale) <= 2) return before.orientation;
    const axis = screenAxis();
    if (axis && before.axis && axis !== before.axis) {
      return before.orientation === 'portrait' ? 'landscape' : 'portrait';
    }
    return viewportOrientation();
  }

  // Request the system keyboard inside the tap that opened it. Save the picture before focus
  // can move or resize the viewport.
  setIme(on) {
    if (!this.expanded || on === this.ime || this.pendingIme) return;
    const start = on ? (this.composeStart ?? inputViewport()) : this.imeStart;
    const pending = this.pendingIme = { on, start };
    pending.timer = setTimeout(() => {
      pending.timer = null;
      this.relayout();
    }, IME_SWITCH_MS);
    this.inputMode = on ? 'ime' : 'keypad';
    store.set(this.inputKey, this.inputMode);
    if (on) {
      this.focusIme(start);
    } else {
      this.blurIme();
      this.relayout();
    }
  }

  clearImeSwitch() {
    clearTimeout(this.pendingIme?.timer);
    this.pendingIme = null;
  }

  focusIme(start = this.composeStart ?? inputViewport()) {
    if (!this.composeStart) this.content().beginIme?.();
    this.imeStart = start;
    this.typer.focus({ preventScroll: true });
    this.relayout();
  }

  blurIme() {
    this.imeShown = false;
    this.imeStart = null;
    if (document.activeElement === this.typer) {
      this.typer.blur();
      this.stage.focus({ preventScroll: true });
    }
  }

  composeFocus(focused) {
    if (focused && !this.imeStart) this.content().beginIme?.();
    this.composeStart = focused ? (this.imeStart ?? inputViewport()) : null;
    this.relayout();
  }

  resetActions(target) {
    this.images.cancel(target);
    if (!target || this.content().keyboardInput === target) this.compose.close();
  }

  refreshActions() {
    this.compose.sync();
    if (!this.keypad) return;
    this.composeKey.disabled = this.compose.context === undefined;
    this.imageKey.hidden = !this.images.supported;
    this.images.name(this.imageKey);
    this.imageKey.disabled = !this.images.ready;
  }

  build() {
    this.typer = h('textarea', { class: 'typer', 'data-typing-target': true, autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': t('kb.typerLabel') });
    this.textInput.bind(this.typer);
    this.bindTyperKeys(this.typer);
    this.preview = h('div', { class: 'kb-preview', hidden: true, 'aria-live': 'polite' });
    this.typer.addEventListener('compositionupdate', (e) => {
      this.preview.textContent = e.data || '';
      this.preview.hidden = !e.data;
    });
    this.typer.addEventListener('compositionend', () => { this.preview.hidden = true; });
    this.typer.addEventListener('blur', () => {
      if (!this.imeStart) return;
      this.imeStart = null;
      this.imeShown = false;
      this.relayout();
    });

    this.keys = new Map(); // code -> elements showing it
    const mac = this.mac();
    const key = ([baseLabel, code, shifted, wide, extra], fixed = false) => {
      const defaultLabel = baseLabel ?? t(`kb.key.${code}`);
      const label = mac ? MAC_MODIFIERS[code] ?? defaultLabel : defaultLabel;
      const name = mac && code === 'MetaLeft' ? t('kb.key.command')
        : mac && code.startsWith('Alt') ? t(`kb.key.mac${code}`)
          : !extra && KEY_NAMES.has(code) ? t(`kb.key.${code}`) : label;
      const el = h('button', { class: `kb-key${MOD_KEYS.has(code) ? ' mod' : ''}`, type: 'button', 'data-code': code, 'aria-label': name });
      el.defaults = { label, shifted, name, fixed: fixed || MOD_KEYS.has(code) };
      el.extra = extra ?? [];
      this.paint(el);
      if (wide) el.style.flexGrow = String(wide);
      if (!this.keys.has(code)) this.keys.set(code, []);
      this.keys.get(code).push(el);
      return el;
    };
    // The bar above the keys: drag it to move the keyboard; “Input method” beside the grip, what the
    // input method is composing in the middle, Hide keyboard at the right.
    const grip = h('div', { class: 'kb-grip', 'aria-hidden': 'true' }, h('span'), h('span'), h('span'));
    this.toggleKey = h('button', { type: 'button', onclick: () => this.toggle() });
    this.toggleKey.innerHTML = ICONS.hideKeyboard;
    const tip = this.imeTip = h('div', { class: 'kb-tip tip-surface', id: 'kb-ime-tip', role: 'tooltip', hidden: true });
    this.imeKey = h('button', { class: 'btn on-dark compact kb-ime', type: 'button', 'aria-describedby': 'kb-ime-tip', onclick: () => {
      tip.hidden = true;
      this.setIme(!this.ime);
    } });
    // Explained under the mouse, at once: a computer has its input method already, and the
    // button only matters where a tap brings the system keyboard up.
    this.imeKey.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') tip.hidden = false; });
    this.imeKey.addEventListener('pointerleave', () => { tip.hidden = true; });
    this.composeKey = h('button', {
      class: 'btn on-dark icon compact kb-action', type: 'button', 'aria-label': t('terminal.compose'), title: t('terminal.compose'),
      onclick: () => this.compose.open(),
    }, svg(ICONS.compose));
    this.imageKey = this.images.button();
    const bar = this.bar = h('div', { class: 'kb-bar' }, grip, h('div', { class: 'kb-ime-wrap' }, this.imeKey, tip),
      this.preview, this.composeKey, this.imageKey, this.toggleKey);
    const rows = KEYBOARD_ROWS.map((row) => h('div', { class: 'kb-row' }, row.map((entry) => key(entry))));
    const arrow = h('button', { class: 'kb-key', type: 'button', 'aria-label': t('kb.arrows'), 'data-joystick': '' }, '✥');
    const modifiers = QUICK_MODIFIERS.map(([label, code]) => key([mac && code === 'ShiftLeft' ? '⇧' : label, code], true));
    const quick = h('div', { class: 'kb-quick' }, modifiers, QUICK_KEYS.map((entry) => key(entry, true)), arrow,
      key(['Enter', 'Enter'], true));
    const pad = h('div', { class: 'keypad', role: 'group', 'aria-label': t('tb.keyboard') }, this.typer, bar, quick, ...rows);

    // One entry per finger on a key, so several keys can be down at once.
    this.fingers = new Map(); // pointerId -> { code, el, applied, timer }
    this.joystick = null;
    pad.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const el = e.target.closest('.kb-key[data-code]');
      // Keys never take the focus: it stays with the screen (or the input method's text box).
      if (e.target.closest('button')) e.preventDefault();
      if (this.blocked()) return;
      if (e.target === arrow && !this.joystick) {
        this.joystick = { id: e.pointerId, x: e.clientX, y: e.clientY };
        try { arrow.setPointerCapture(e.pointerId); } catch { /* the pointer ended */ }
        return;
      }
      if (!el || [...this.fingers.values()].some(({ code }) => code === el.dataset.code)) return;
      this.keyboard().noteEvent(e);
      try { el.setPointerCapture(e.pointerId); } catch { /* fine */ }
      this.keyDown(e.pointerId, el);
    });
    arrow.addEventListener('pointermove', (e) => {
      const stick = this.joystick;
      if (stick?.id !== e.pointerId) return;
      const dx = e.clientX - stick.x;
      const dy = e.clientY - stick.y;
      const code = Math.hypot(dx, dy) < 6 ? undefined
        : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft')
        : (dy > 0 ? 'ArrowDown' : 'ArrowUp');
      if (code === stick.code) return;
      this.keyUp(stick.id);
      stick.code = code;
      if (code) {
        this.keyboard().noteEvent(e);
        this.keyDown(stick.id, arrow, code);
      }
    });
    const up = (e) => {
      if (this.joystick?.id === e.pointerId) this.joystick = null;
      if (!this.fingers.has(e.pointerId)) return;
      e.stopPropagation();
      this.keyUp(e.pointerId);
    };
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
    pad.addEventListener('lostpointercapture', up);
    keepEvents(pad, ['pointermove', 'touchstart', 'contextmenu', 'wheel']);

    // Moved up or down by its bar (not by the bar's buttons); the place is remembered.
    let top0 = 0;
    draggable(bar, {
      axis: 'y',
      ignore: (e) => !this.expanded || this.pendingIme || this.imeShown || (this.orientation() === 'portrait' && this.compose.opened)
        || !!e.target.closest('button'),
      start: () => { top0 = pad.getBoundingClientRect().top - visibleArea().y; },
      move: (dx, dy) => {
        const v = visibleArea();
        const r = pad.getBoundingClientRect();
        const y = Math.min(v.h - r.height, Math.max(0, top0 + dy));
        this.placePad(pad, v.y + y);
        pad.place = { x: 0.5, y: y / Math.max(1, v.h - r.height) };
      },
      end: () => {
        if (pad.place) this.savePlace('kb', pad.place);
        this.relayout();
      },
    });
    this.syncModifiers(pad);
    return pad;
  }

  // A key's face: the computer's label for it when known, else the default one.
  paint(el) {
    const d = el.defaults;
    const [label, shifted] = (!d.fixed && layoutLabel(this.hostLayout, el.dataset.code)) || [d.label, d.shifted];
    const main = h('span', { class: 'kb-main' }, label);
    if (shifted) el.replaceChildren(h('span', { class: 'kb-alt' }, shifted), main);
    else el.replaceChildren(main);
    el.setAttribute('aria-label', d.name === d.label ? label : d.name);
  }

  // The computer's keyboard layout: its keys are drawn as they type there.
  setLayout(m) {
    this.hostLayout = { labels: m.labels || {}, shift: m.shift || {} };
    for (const els of this.keys?.values() || []) for (const el of els) this.paint(el);
  }

  keyDown(finger, el, code = el.dataset.code) {
    if (MOD_KEYS.has(code)) {
      // Held with another key: down on the remote computer, like a real one. Tapped alone: it
      // applies to the next key (tapped twice quickly: it stays on), and the remote computer
      // sees nothing, so a lone Win does not open Start. Held alone a moment, it goes down
      // too (Shift while clicking).
      const was = this.mods.get(code) || 0;
      this.mods.delete(code);
      const f = { code, el, mod: true, was, used: false, sent: false };
      f.timer = setTimeout(() => {
        if (this.fingers.get(finger) !== f || f.sent) return;
        f.sent = true;
        this.press(code, true);
      }, 400);
      this.fingers.set(finger, f);
    } else {
      for (const f of this.fingers.values()) {
        if (!f.mod) continue;
        f.used = true;
        if (!f.sent) { f.sent = true; clearTimeout(f.timer); this.press(f.code, true); }
      }
      const held = new Set([...this.fingers.values()].map((f) => f.code));
      const applied = [...new Set([...this.mods.keys(), ...(el.extra ?? [])])].filter((m) => !held.has(m));
      for (const m of applied) this.press(m, true);
      this.press(code, true);
      // Held long, it repeats, as a real keyboard does (Backspace, arrows, letters).
      const timer = code === 'CapsLock' ? null : setTimeout(function repeat() {
        if (!this.fingers.has(finger)) return;
        this.keyboard().sink.send({ t: Control.KEY, c: code, d: true });
        this.fingers.get(finger).timer = setTimeout(repeat.bind(this), 60);
      }.bind(this), 500);
      this.fingers.set(finger, { code, el, mod: false, applied, timer });
    }
    el.classList.add('down');
    buzz(5);
    this.syncModifiers();
  }

  keyUp(finger) {
    const f = this.fingers.get(finger);
    if (!f) return;
    this.fingers.delete(finger);
    clearTimeout(f.timer);
    f.el.classList.remove('down');
    if (f.mod) {
      if (f.sent) this.press(f.code, false);
      if (!f.used && !f.sent) {
        const now = performance.now();
        const twice = this.lastModTap && this.lastModTap.code === f.code && now - this.lastModTap.t < 400;
        this.lastModTap = { code: f.code, t: now };
        const next = f.was === 0 ? 1 : (f.was === 1 && twice ? 2 : 0);
        if (next) this.mods.set(f.code, next);
      }
    } else {
      this.press(f.code, false);
      for (const m of [...f.applied].reverse()) {
        this.press(m, false);
        if (this.mods.get(m) === 1) this.mods.delete(m);
      }
    }
    this.syncModifiers();
  }

  press(code, down) {
    this.keyboard().press(code, down);
  }

  // Lets go of every key held on the screen (the keyboard closes, the page is left).
  release() {
    this.joystick = null;
    if (!this.fingers) return;
    for (const finger of [...this.fingers.keys()]) this.keyUp(finger);
  }

  // Shows which modifiers are on, and what the keys type with Shift.
  syncModifiers(pad = this.keypad) {
    if (!this.keys) return;
    const held = new Set(this.fingers ? [...this.fingers.values()].map((f) => f.code) : []);
    for (const code of MOD_KEYS) {
      const st = held.has(code) ? 3 : this.mods.get(code) || 0;
      for (const el of this.keys.get(code) || []) {
        el.setAttribute('aria-pressed', st ? 'true' : 'false');
        el.classList.toggle('locked', st === 2);
      }
    }
    const shift = held.has('ShiftLeft') || held.has('ShiftRight') || this.mods.has('ShiftLeft') || this.mods.has('ShiftRight');
    pad?.classList.toggle('shift', shift);
  }

  placePad(pad, top) {
    if (top === undefined) this.root().style.removeProperty('--keyboard-top');
    else {
      const value = `${top}px`;
      if (pad) pad.style.top = value;
      this.root().style.setProperty('--keyboard-top', value);
    }
  }

  layout() {
    // A visibility change has already laid out the session with the new bar or keypad.
    if (this.followWindow()) return;
    const pad = this.keypad;
    const view = visibleArea();
    const search = this.content().searchFocused;
    const start = this.composeStart ?? this.imeStart;
    const pending = this.pendingIme;
    let area = (start || search || pending) && keyboardArea(view, document.documentElement.clientHeight,
      start ?? pending?.start ?? view, navigator.virtualKeyboard?.boundingRect);
    if (pending) {
      // Use the old geometry until the viewport matches the requested mode or the wait expires.
      if (!!area !== pending.on && pending.timer !== null) return;
      this.clearImeSwitch();
      this.release();
      this.ime = pending.on;
      if (!start && !search) area = null;
    }
    if (!area && this.imeShown && this.imeStart) this.blurIme();
    this.imeShown = !!this.imeStart && !!area;
    let stripTop;
    if (pad) {
      pad.classList.toggle('ime', this.ime || !!((this.composeStart || search) && area));
      pad.classList.toggle('ime-shortcuts', this.ime);
      const label = t(this.ime ? 'kb.keyboard' : 'kb.ime');
      const tip = t(this.ime ? 'kb.keyboardTip' : 'kb.imeTip');
      if (this.imeKey.textContent !== label) this.imeKey.textContent = label;
      if (this.imeTip.textContent !== tip) this.imeTip.textContent = tip;
      const v = area || view;
      pad.style.left = `${v.x}px`;
      pad.style.width = `${v.w}px`;
      const height = pad.getBoundingClientRect().height;
      const room = Math.max(0, v.h - height);
      // The collapsed bar and keyboards above the system IME sit at the viewport edge.
      const saved = this.expanded && !area && !(this.orientation() === 'portrait' && this.compose.opened)
        ? this.savedPlace('kb') : null;
      const fraction = Number.isFinite(saved?.y) ? saved.y : 1;
      stripTop = v.y + fraction * room;
    }
    if (!pad && area) stripTop = area.y + area.h;
    this.placePad(pad, stripTop);

    this.placeKeypad(pad, area, stripTop);
    if (!area) this.content().endIme?.(!!(this.composeStart || this.imeStart));
  }

  // Leave the larger space for content when the keyboard floats. A docked bar or system
  // keyboard always leaves the space above it. The compose box shares that same space.
  placeKeypad(pad, area, stripTop) {
    const content = this.content();
    const surface = content.keyboardSurface;
    if (!surface) return;
    const stage = this.stage.getBoundingClientRect();
    const key = pad?.getBoundingClientRect();
    const above = !this.expanded || !key || key.top - stage.top >= stage.bottom - key.bottom;
    const top = area?.y ?? (above ? stage.top : key.bottom);
    const left = area?.x ?? stage.left;
    const right = area ? area.x + area.w : stage.right;
    let bottom = area || above && key ? stripTop : stage.bottom;
    if (this.compose.opened) {
      const box = this.compose.el;
      box.style.bottom = `${Math.max(0, stage.bottom - bottom)}px`;
      box.style.left = `${Math.max(0, left - stage.left)}px`;
      box.style.right = `${Math.max(0, stage.right - right)}px`;
      bottom = box.getBoundingClientRect().top;
    }
    if (this.placeSurface) this.placeSurface({ stage, bottom });
    else if (area && content.placeIme) {
      surface.style.inset = '';
      content.placeIme(area, bottom);
    } else {
      surface.style.inset = [top - stage.top, stage.right - right, stage.bottom - bottom, left - stage.left]
        .map((gap) => `${Math.max(0, gap)}px`).join(' ');
    }
  }

  // The modifiers tapped once have been used by a key or a character: they let go.
  usedMods() {
    for (const [m, st] of this.mods) if (st === 1) this.mods.delete(m);
    this.syncModifiers();
  }

  // Keys a physical keyboard presses while the text box has the focus (it is not the screen's):
  // those that type no text, and combinations.
  bindTyperKeys(ta) {
    ta.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229 || this.keyboard().sink.nativeKey?.(e)) return;
      const special = ['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];
      const extra = [e.ctrlKey && 'ControlLeft', e.altKey && 'AltLeft', e.metaKey && 'MetaLeft'].filter(Boolean);
      if (special.includes(e.key) || (extra.length && e.code)) {
        e.preventDefault();
        if (e.shiftKey && extra.length) extra.push('ShiftLeft');
        this.textInput.typeKey(special.includes(e.key) ? (e.key === 'Enter' ? 'Enter' : e.code || e.key) : e.code, extra, e);
        resetBox(ta);
      }
    });
  }
}

const screenAxis = () => window.screen.orientation?.type.split('-')[0];
const inputViewport = () => ({ ...visibleArea(), orientation: viewportOrientation(), axis: screenAxis() });
