import { Unicode11Addon } from '../../../vendor/addon-unicode11.mjs';

export function enableUnicode11(terminal) {
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = '11';
}
