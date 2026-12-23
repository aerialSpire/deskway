// The frame can read the same account layout before the workspace itself loads.
import { ownCard } from '../app/windows.js';
import { store, tabStore } from '../../core/env.js';
import { sidebarWidth } from '../../ui/sidebar-motion.js';
import { placeKey } from '../../models/place.js';
import { namedLayouts } from '../../models/named-layouts.js';

export const WORKSPACE_SIDEBAR_WIDTH = 288;

const VERSION = 1;
const storage = ownCard ? tabStore : store;

export function readWorkspace(account) {
  let saved;
  try { saved = JSON.parse(storage.get(placeKey(account))); } catch { return {}; }
  return { ...saved, workspace: saved?.workspace?.version === VERSION ? saved.workspace : undefined };
}

export function initialSidebarWidth(account) {
  const width = readWorkspace(account).workspace?.prefs?.groupSidebarWidth;
  return sidebarWidth(Number.isFinite(width) ? width : WORKSPACE_SIDEBAR_WIDTH);
}

// Only the popped card's own view and read position follow it to the new window.
export function cardWorkspace({ id, tool, computer, view, epoch, layout, selectedComputers, saved }) {
  const stamp = saved?.lastShown?.[id];
  return { place: { tool, computer, at: {} }, selectedComputers,
    workspace: { version: VERSION, epoch, prefs: saved?.prefs, layout, views: view ? { [id]: view } : {},
      lastShown: stamp == null ? undefined : { [id]: stamp } } };
}

export function saveWorkspace(account, { workspace, ...state }) {
  storage.set(placeKey(account), JSON.stringify({ ...state, workspace: workspace && { ...workspace, version: VERSION } }));
}

// Named layouts (models/named-layouts.js) stand beside the saved workspace, in the same format version: a layout of an
// older format is not offered.
const layoutsKey = (account) => placeKey(account) + '.layouts';

export function readLayouts(account) {
  let saved;
  try { saved = JSON.parse(storage.get(layoutsKey(account))); } catch { return []; }
  return saved?.version === VERSION ? namedLayouts(saved.layouts) : [];
}

export function saveLayouts(account, layouts) {
  storage.set(layoutsKey(account), JSON.stringify({ version: VERSION, layouts }));
}
