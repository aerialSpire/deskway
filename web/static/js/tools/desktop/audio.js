// The desktop's sound track, the browser's preference and its playback controls.
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { store } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { Progress } from '../../ui/progress.js';
import { nameTool, toolButton } from '../../ui/tool-button.js';

export class Sound {
  constructor(s) {
    this.s = s;
    this.on = store.get('deskway.sound') !== '0';
    this.showing = s.currentView === 'desktop';
    this.available = false;
    this.state = '';
    this.attempt = 0;
    this.el = h('audio', { hidden: true });
    this.progress = new Progress(s.stack);
    this.button = toolButton({ icon: ICONS.sound, hidden: true, onclick: () => this.press() });
    this.draw();
  }

  track(track) {
    this.el.srcObject = new MediaStream([track]);
    if (this.available && this.on) void this.play();
  }

  sync() {
    const available = this.s.hasCap(CAPS.AUDIO) && this.s.connection.audioTransceiver?.currentDirection === 'recvonly';
    if (available !== this.available) {
      this.available = available;
      this.button.hidden = !available;
      if (available && this.on) void this.play();
      if (!available) {
        this.lastSent = undefined;
        this.stop();
      }
    }
    if (available && this.s.connected && this.lastSent !== this.on
        && this.s.send({ t: Control.AUDIO, on: this.on })) this.lastSent = this.on;
  }

  press() {
    if (this.state === 'warn') { void this.play(); return; }
    this.on = !this.on;
    store.set('deskway.sound', this.on ? '1' : '0');
    this.sync();
    if (this.on) {
      this.draw();
      void this.play();
    } else {
      this.stop();
    }
  }

  resume() {
    if (this.state === 'warn') void this.play();
  }

  setShowing(showing) {
    if (this.showing === showing) return;
    this.showing = showing;
    if (showing) void this.play();
    else this.stop();
  }

  async play() {
    if (!this.showing || !this.available || !this.on || !this.el.srcObject) return;
    const attempt = ++this.attempt;
    try {
      await this.el.play();
      if (attempt !== this.attempt) return;
      this.state = 'ok';
      this.progress.remove();
    } catch (error) {
      if (attempt !== this.attempt || error.name !== 'NotAllowedError') return;
      this.state = 'warn';
      this.progress.draw({
        label: t('sound.paused'),
        actions: [{ text: t('sound.play'), accent: true, run: () => this.play() }],
        close: { label: t('common.close'), run: () => this.progress.remove() },
      });
    }
    this.draw();
  }

  draw() {
    this.button.setAttribute('aria-pressed', String(this.on));
    const paused = this.on && this.state === 'warn';
    this.button.replaceChildren(svg(this.on ? ICONS.sound : ICONS.soundOff), paused ? h('span', { class: 'dot warn', 'aria-hidden': 'true' }) : '');
    const label = t(!this.on ? 'tb.soundOff' : paused ? 'tb.soundPaused' : 'tb.soundOn');
    nameTool(this.button, label);
  }

  stop() {
    this.attempt++;
    this.el.pause();
    this.progress.remove();
    this.state = '';
    this.draw();
  }

  reset() {
    this.stop();
    this.el.srcObject = null;
    this.available = false;
    this.lastSent = undefined;
    this.button.hidden = true;
  }
}
