import { iconButton } from '../../controls.js';
import { t } from '../../../core/i18n.js';
import { iconOf, terminalAppIcon } from '../shell/card.js';

export const button = (icon, label, action, { class: style = 'plain', ...attrs } = {}) =>
  iconButton(icon, { size: 'control', class: style, 'data-keyboard-focus': true, 'aria-label': label, title: label, onclick: action, ...attrs });

export function programIcon(row) {
  const icon = terminalAppIcon();
  const { program, tone } = iconOf(row);
  icon.update(program, tone);
  return icon.el;
}
