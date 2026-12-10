import { iconButton, ICONS } from '../../dom.js';
import { t } from '../../i18n.js';
import { terminalProgress } from '../../terminal-groups.js';
import { terminalAppIcon, terminalNumber } from '../../shell/card.js';
import { paneTitle } from '../../shell/title.js';

export const button = (icon, label, action, { class: style = 'plain', ...attrs } = {}) =>
  iconButton(icon, { size: 'control', class: style, 'data-keyboard-focus': true, 'aria-label': label, title: label, onclick: action, ...attrs });

export const backButton = (action, close) => button(close ? ICONS.close : ICONS.titleBack, t('common.back'), action, { class: 'plain terminal-portrait-back' });
export const titleOf = (row) => paneTitle(row, 'program').text || row?.shell || (row ? terminalNumber(row) : t('terminal.label'));
export function programIcon(row) {
  const icon = terminalAppIcon();
  icon.update(row?.program, row && terminalProgress(row, t).tone);
  return icon.el;
}
