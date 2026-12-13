// The computer's displays: the “Screen” button (only with several) and its panel to switch.
// The choice is remembered per computer, and taken again at the next session. This module also
// owns the displays' order and numbering and the remembered choice for the computer's page
// (pages/detail.js), so both say the same.
//
// Public surface: chosenDisplay(computerId), rememberDisplay(computerId, displayId),
// orderedDisplays(list); class Displays: list, current, button, onDisplays(m), choose(id),
// syncButton(), restore(), choices(), buildPanel().
import { h } from '../../core/dom.js';
import { store } from '../../core/env.js';
import { bindTexts, t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { toolButton } from '../../ui/tool-button.js';

const chosenKey = (computerId) => `deskway.display.${computerId}`;
// The display this browser used last on the computer, or null.
export const chosenDisplay = (computerId) => store.get(chosenKey(computerId));
export const rememberDisplay = (computerId, displayId) => store.set(chosenKey(computerId), displayId);

// The displays with an area, left to right (then top to bottom): display n is the n-th here.
export const orderedDisplays = (list) => (Array.isArray(list) ? list.filter((x) => x && x.w > 0 && x.h > 0) : [])
  .sort((a, b) => a.x - b.x || a.y - b.y);

export class Displays {
  constructor(s) {
    this.s = s;
    this.list = [];
    this.current = null;
    this.restored = false;
    this.button = toolButton({ hidden: true, 'aria-pressed': 'false', onclick: () => s.toolbar.togglePanel('displays') }, t('tb.screen'));
  }

  onDisplays(m) {
    this.list = m.list || [];
    this.current = m.cur;
    const shown = orderedDisplays(this.list);
    const idx = shown.findIndex((d) => d.id === m.cur);
    this.syncButton();
    bindTexts(this.button, () => {
      this.button.replaceChildren(t('tb.screen'), idx >= 0 ? h('span', { class: 'tool-count' }, `${idx + 1}/${shown.length}`) : '');
      this.button.ariaLabel = t('display.switchLabel', { i: idx + 1, total: shown.length });
    });
    this.restore();
    this.s.toolbar.refreshPanel('displays');
    this.s.toolbar.refreshPanel('views');
  }

  syncButton() {
    this.button.hidden = !this.s.hasCap(CAPS.DESK) || this.list.length < 2;
  }

  // Restore the choice once the session can send it if the offer omitted the display.
  restore() {
    if (this.restored || !this.s.connected || !this.s.hasCap(CAPS.DESK) || !this.list.length) return;
    this.restored = true;
    const want = chosenDisplay(this.s.device.id);
    if (want && want !== this.current && this.list.some((d) => d.id === want)) this.choose(want);
  }

  choose(id) {
    rememberDisplay(this.s.device.id, id);
    if (!this.s.connected || !this.s.hasCap(CAPS.DESK) || this.s.link?.deskState !== 'open') return;
    this.restored = true;
    if (id === this.current) return;
    this.s.send({ t: Control.DISPLAY, v: id });
    this.s.pointer.cursor = { x: 0.5, y: 0.5 };
    this.s.video.setZoom(1, 0, 0, 0, 0);
    this.s.video.zoomEnded();
  }

  choices() {
    const displays = orderedDisplays(this.current === null ? this.s.device.displays : this.list);
    const current = this.current ?? (displays.find(({ id }) => id === chosenDisplay(this.s.device.id))
      ?? displays.find(({ primary }) => primary) ?? displays[0])?.id;
    return displays.map(({ id, primary, w, h }, index) => ({
      id, primary, name: t('display.name', { i: index + 1 }), size: w + '×' + h, current: id === current, index,
    }));
  }

  buildPanel() {
    return h('div', { class: 'panel displays' }, this.choices().map(({ id, index, name, primary, size, current }) => h('button', {
      class: 'option display-btn', type: 'button',
      'aria-pressed': String(current),
      onclick: () => { this.choose(id); this.s.toolbar.togglePanel('displays'); },
    },
    h('span', { class: 'display-name' }, primary ? t('display.nameMain', { i: index + 1 }) : name),
    h('span', { class: 'display-size' }, size))));
  }
}
