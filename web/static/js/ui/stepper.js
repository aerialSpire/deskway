import { h, svg } from '../core/dom.js';

const icon = (path) => svg(`<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`);

export function stepper(min, max, change, labels) {
  const output = h('output');
  const button = (delta, face) => h('button', { type: 'button', onclick: () => change(Number(output.value) + delta) }, face);
  const smaller = button(-1, labels?.[0] ?? icon('M3 8h10'));
  const larger = button(1, labels?.[1] ?? icon('M3 8h10M8 3v10'));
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
