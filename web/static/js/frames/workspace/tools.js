// The resource tools as the person sees them: each one's name and icon.
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';

const LOOK = { terminal: ['terminal', 'terminal.label'], desktop: ['screen', 'terminal.desktop'], files: ['folder', 'files.label'] };
export const toolName = (tool) => t(LOOK[tool][1]);
export const toolArtwork = tool => h('img', { alt: '', draggable: false,
  src: new URL('../../ui/terminal/shell/terminal-icons/nav-' + tool + '.svg', import.meta.url).href });
export const toolIcon = (tool) => svg(ICONS[LOOK[tool][0]]);
