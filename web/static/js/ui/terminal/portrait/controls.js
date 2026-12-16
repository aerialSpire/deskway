import { iconButton } from '../../controls.js';
import { iconOf, terminalAppIcon } from '../shell/card.js';

export const button = (icon, label, action, { class: style = 'plain', ...attrs } = {}) =>
  iconButton(icon, { size: 'control', class: style, 'data-keyboard-focus': true, 'aria-label': label, title: label, onclick: action, ...attrs });

export function programIcon(row) {
  const icon = terminalAppIcon();
  icon.update(iconOf(row));
  return icon.el;
}
