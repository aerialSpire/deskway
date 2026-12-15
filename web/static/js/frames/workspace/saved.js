// The frame can read the same account layout before the workspace itself loads.
import { ownCard } from '../app/windows.js';
import { store, tabStore } from '../../core/env.js';
import { sidebarWidth } from '../../ui/sidebar-motion.js';
import { placeKey } from '../../models/place.js';

export const WORKSPACE_SIDEBAR_WIDTH = 288;

const storage = ownCard ? tabStore : store;

export function readWorkspace(account) {
  let saved;
  try { saved = JSON.parse(storage.get(placeKey(account))); } catch { return {}; }
  return { ...saved, workspace: saved?.workspace?.version === 1 ? saved.workspace : undefined };
}

export function initialSidebarWidth(account) {
  const width = readWorkspace(account).workspace?.prefs?.groupSidebarWidth;
  return sidebarWidth(Number.isFinite(width) ? width : WORKSPACE_SIDEBAR_WIDTH);
}

export function saveWorkspace(account, value) {
  storage.set(placeKey(account), JSON.stringify(value));
}
