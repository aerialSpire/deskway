// The tools as the person sees them, the workspace's three and a device's own: each one's name and icon.
import { svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { DEVICE_TOOLS } from '../../models/device-tools.js';
import { t } from '../../core/i18n.js';

const LOOK = { terminal: ['terminal', 'terminal.label'], desktop: ['screen', 'terminal.desktop'], files: ['folder', 'files.label'],
  ...Object.fromEntries(Object.entries(DEVICE_TOOLS).map(([tool, { icon, name }]) => [tool, [icon, name]])) };
export const toolName = (tool) => t(LOOK[tool][1]);
export { toolArtwork } from '../../ui/terminal/shell/card.js';
export const toolIcon = (tool) => svg(ICONS[LOOK[tool][0]]);
