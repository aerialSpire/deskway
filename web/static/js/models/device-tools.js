// The tools that look into a device beside its screen: its apps, the elements on its screen, its log and its
// notifications. Each is declared once here: its icon (ICONS), its name (a catalog key) and the operation a device
// answers when it has the tool (proto/tools.json). They always belong to one device, so they are never a place of the
// workspace (place.js): they open as views, beside a phone's screen (tools/device/panel.js) or as a page. Pure.
//
// Public surface: DEVICE_TOOLS, isDeviceTool(tool), deviceTools(d), offersOperation(d, name).
import { CAPS } from '../core/proto.js';

export const DEVICE_TOOLS = Object.freeze({
  apps: { icon: 'tools', name: 'inspect.apps', operation: 'app_list' },
  elements: { icon: 'elements', name: 'inspect.elements', operation: 'ui_tree' },
  log: { icon: 'log', name: 'inspect.log', operation: 'logs' },
  notifications: { icon: 'bell', name: 'inspect.notifications', operation: 'notifications' },
});

export const isDeviceTool = (tool) => Object.hasOwn(DEVICE_TOOLS, tool);

export const offersOperation = (d, name) => !!d?.tools?.includes(name);

// The ones this device offers, as its host last said; the server keeps that while the device is offline.
export const deviceTools = (d) => d?.caps?.includes(CAPS.INSPECT)
  ? Object.keys(DEVICE_TOOLS).filter((tool) => offersOperation(d, DEVICE_TOOLS[tool].operation)) : [];
