// A tool in the workspace's bar: an icon with its name in the shared tip (tip.js). Beside the icon it can carry a
// small mark, like a count. The name is also what ⋯ calls it when the bar has no room.
//
// Public surface: toolButton({ icon, label, ... }, ...marks), nameTool(button, label, tip). Names are keys or formatters.
import { bindTexts, t } from '../core/i18n.js';
import { h, svg } from '../core/dom.js';

export function toolButton({ icon, label, tip, ...attrs }, ...marks) {
  const button = h('button', { type: 'button', 'data-keyboard-focus': true, ...attrs,
    class: `btn text icon compact tool${attrs.class ? ` ${attrs.class}` : ''}` }, svg(icon), ...marks);
  if (label) nameTool(button, label, tip);
  return button;
}

const text = value => typeof value === 'function' ? value() : t(value);

export function nameTool(button, label, tip = label) {
  bindTexts(button, () => {
    button.setAttribute('aria-label', text(label));
    button.setAttribute('data-tip', text(tip));
  });
}
