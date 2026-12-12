import { h, svg } from '../core/dom.js';

import { ICONS } from './controls.js';

export function stepper(min, max, change, labels) {
  const output = h('output');
  const button = (delta, face) => h('button', { type: 'button', onclick: () => change(Number(output.value) + delta) }, face);
  const smaller = button(-1, labels?.[0] ?? svg(ICONS.minus));
  const larger = button(1, labels?.[1] ?? svg(ICONS.plus));
  return {
    el: h('span', { class: 'stepper' }, smaller, output, larger),
    update(value, smallerLabel, largerLabel) {
      output.value = String(value);
      smaller.disabled = value <= min;
      larger.disabled = value >= max;
      smaller.setAttribute('aria-label', smallerLabel);
      larger.setAttribute('aria-label', largerLabel);
    },
  };
}
