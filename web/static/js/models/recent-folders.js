// The folders this browser showed lately on each computer, newest first.
import { store } from '../core/env.js';
import { displayName } from './file-listing.js';

const KEPT = 8;
const keyOf = (computer) => `deskway.files.recent.${computer}`;

function read(computer) {
  try {
    const paths = JSON.parse(store.get(keyOf(computer)));
    if (Array.isArray(paths)) return paths.filter((path) => Array.isArray(path) && path.length && path.every((part) => typeof part === 'string'));
  } catch { /* Nothing readable was kept. */ }
  return [];
}

export function rememberFolder(computer, path) {
  if (!path.length) return;
  const key = JSON.stringify(path);
  store.set(keyOf(computer), JSON.stringify([path, ...read(computer).filter((other) => JSON.stringify(other) !== key)].slice(0, KEPT)));
}

export const recentFolders = (computers) => computers.flatMap(({ id }) => read(id).map((path) => ({ computer: id, path, name: displayName(path.at(-1)) })));
