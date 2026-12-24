// The mouse panel for touch screens: left and right buttons and a scroll strip, at the screen's
// edge. Portrait: a row along the bottom of the picture surface.
// Landscape: a column at the right edge. Either way it moves by its grip, and where it was put
// is remembered per orientation.
//
// Public surface: button, el (null while closed), toggle(on),
// release(), layout().
import { h, keepEvents } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { store, buzz, HAS_MOUSE } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { Control } from '../../core/proto.js';
import { draggable, PortraitPanel } from '../../ui/floating.js';
import { toolButton } from '../../ui/tool-button.js';
import { isHandheld } from '../../models/device-kind.js';

const CHOICE = 'deskway.mousepad';

export class MousePad extends PortraitPanel {
  constructor(s) {
    super();
    this.s = s;
    this.surface = s.desktopStage ?? s.stage;
    this.el = null;
    this.button = toolButton({ icon: ICONS.mouse, label: 'tb.mouse', 'aria-pressed': 'false', onclick: () => this.toggle() });
  }

  orientation() { return this.s.osk.orientation(); }

  build() {
    const p = this.s.pointer;
    const left = h('button', { class: 'btn on-dark pad-btn', type: 'button', 'aria-label': t('pad.leftLabel') }, t('pad.left'));
    const right = h('button', { class: 'btn on-dark pad-btn', type: 'button', 'aria-label': t('pad.rightLabel') }, t('pad.right'));
    const strip = h('div', { class: 'pad-scroll', role: 'slider', 'aria-label': t('pad.scrollLabel') }, h('span', {}, t('pad.scroll')));
    // Left: a tap clicks; holding it keeps the button down so a finger on the screen drags,
    // until the next tap. The press stays this button's while the finger wanders on it.
    let holdTimer = null;
    let heldDown = false;
    left.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { left.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      holdTimer = setTimeout(() => {
        holdTimer = null;
        heldDown = true;
        left.classList.add('selected');
        p.button(0, true);
        buzz(15);
      }, 450);
    });
    left.addEventListener('pointerup', () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
        if (heldDown) {
          heldDown = false;
          left.classList.remove('selected');
          p.button(0, false);
        } else {
          p.click(0);
        }
      }
    });
    // Taken away by the system mid-press: not a click; a hold already made stays until the next tap.
    left.addEventListener('pointercancel', () => {
      clearTimeout(holdTimer);
      holdTimer = null;
    });
    right.addEventListener('pointerdown', (e) => e.preventDefault());
    right.addEventListener('pointerup', () => p.click(2));
    // The strip: dragging down scrolls down, as fast as the finger goes.
    let lastY = null;
    strip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      lastY = e.clientY;
      try { strip.setPointerCapture(e.pointerId); } catch { /* fine */ }
      strip.classList.add('active');
    });
    strip.addEventListener('pointermove', (e) => {
      if (lastY === null) return;
      const dy = e.clientY - lastY;
      lastY = e.clientY;
      if (dy) this.s.send({ t: Control.WHEEL, dx: 0, dy: dy * 4 });
    });
    const end = () => { lastY = null; strip.classList.remove('active'); };
    strip.addEventListener('pointerup', end);
    strip.addEventListener('pointercancel', end);
    // A grip to move the panel anywhere over the screen.
    const grip = h('div', { class: 'pad-grip', 'aria-label': t('pad.gripLabel') }, h('span'), h('span'), h('span'));
    p.lockBtn.classList.add('on-dark');
    const pad = h('div', { class: 'mousepad', 'aria-label': t('pad.label') }, grip, p.lockBtn, left, right, strip);
    let from = null;
    draggable(grip, {
      start: () => {
        from = pad.getBoundingClientRect();
      },
      move: (dx, dy) => {
        const box = this.surface.getBoundingClientRect();
        const frame = this.s.video.frame(box);
        const x = Math.max(box.left, Math.min(box.right - pad.offsetWidth, from.left + dx));
        const y = Math.max(box.top, Math.min(box.bottom - pad.offsetHeight, from.top + dy));
        this.place({ x: (x - frame.left) / Math.max(1, frame.width), y: (y - frame.top) / Math.max(1, frame.height) });
      },
      end: () => { if (pad.place) this.savePlace('pad', pad.place); },
    });
    // The panel's pointer events are its own: the screen under it never sees them.
    keepEvents(pad, ['pointerdown', 'pointerup', 'pointercancel', 'pointermove', 'touchstart', 'contextmenu', 'wheel']);
    pad.release = () => {
      clearTimeout(holdTimer);
      holdTimer = null;
      end();
      if (!heldDown) return;
      heldDown = false;
      left.classList.remove('selected');
      p.button(0, false);
    };
    return pad;
  }

  release() { this.el?.release(); }

  layout() {
    this.followWindow();
    const pad = this.el;
    if (!pad) return;
    const portrait = this.s.osk.orientation() === 'portrait';
    pad.classList.toggle('row', portrait);
    if (!portrait) {
      const [grip, lock, left, right, scroll] = pad.children;
      const { rowGap, paddingTop, paddingBottom } = getComputedStyle(pad);
      const controls = grip.getBoundingClientRect().height + left.getBoundingClientRect().height
        + right.getBoundingClientRect().height + parseFloat(getComputedStyle(scroll).minHeight) + lock.getBoundingClientRect().height;
      const minimum = controls + (lock.hidden ? 3 : 4) * parseFloat(rowGap)
        + parseFloat(paddingTop) + parseFloat(paddingBottom);
      pad.classList.toggle('row', this.surface.getBoundingClientRect().height < minimum);
    }
    this.place(this.savedPlace('pad'));
  }

  place(place) {
    const pad = this.el;
    if (!pad) return;
    pad.place = place;
    if (place && Number.isFinite(place.x) && Number.isFinite(place.y)) {
      const box = this.surface.getBoundingClientRect();
      const frame = this.s.video.frame(box);
      const x = frame.left - box.left + place.x * frame.width;
      const y = frame.top - box.top + place.y * frame.height;
      Object.assign(pad.style, {
        left: `clamp(0px, ${x}px, calc(100% - ${pad.offsetWidth}px))`,
        top: `clamp(0px, ${y}px, calc(100% - ${pad.offsetHeight}px))`,
        right: 'auto', bottom: 'auto', transform: 'none',
      });
    } else {
      Object.assign(pad.style, { left: '', top: '', right: '', bottom: '', transform: '' });
    }
  }

  toggle(on) {
    const show = on ?? !this.el;
    this.showManually(show);
    store.set(CHOICE, show ? '1' : '0');
  }

  // A phone or tablet is touched where it is shown: its panel opens only when asked for.
  get canOpenByItself() {
    return !HAS_MOUSE() && store.get(CHOICE) !== '0' && !isHandheld(this.s.device);
  }

  show(show) {
    if (show === !!this.el) return;
    if (show) {
      this.el = this.build();
      this.el.toggleAttribute('inert', !this.s.ready);
      this.surface.append(this.el);
      this.layout();
    } else {
      this.release();
      this.el.remove();
      this.el = null;
    }
    this.button.setAttribute('aria-pressed', String(show));
  }
}
