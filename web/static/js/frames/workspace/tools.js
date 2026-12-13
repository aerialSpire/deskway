// The four tools as the person sees them: each one's name and icon.
import { svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';

const LOOK = { terminal: ['terminal', 'terminal.label'], desktop: ['screen', 'terminal.desktop'], files: ['folder', 'files.label'], ai: ['ai', 'workspace.ai'] };
export const toolName = (tool) => t(LOOK[tool][1]);
export const toolIcon = (tool) => svg(ICONS[LOOK[tool][0]]);
