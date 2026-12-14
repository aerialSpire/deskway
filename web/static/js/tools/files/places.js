// The places of a computer as the workspace names them: home, downloads, and its drives with their label and letter.
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { displayName, safeText } from '../../models/file-listing.js';

// "Data (D:)" on Windows, the mount point elsewhere; a drive without a label is called by its kind.
function driveName({ path, volume }) {
  // The Unix root has no path components, even when volume metadata is unavailable.
  if (!path.length) return '/';
  const root = displayName(path[0]).replace(/\\$/, '');
  if (!/^[A-Z]:$/i.test(root)) return root;
  return `${safeText(volume?.name || '') || t(`files.volume.${volume?.kind ?? 'local'}`)} (${root})`;
}

export const placeName = (place) => place.kind === 'drive' ? driveName(place) : t(place.kind === 'home' ? 'files.home' : `files.place.${place.kind}`);
export const placeIcon = ({ kind }) => kind === 'drive' ? ICONS.drive : ICONS.folder;

// The places the sidebar lists, shortest first: what people open most, then the drives.
export const listedPlaces = (places = []) => places.filter(({ kind }) => ['home', 'downloads', 'drive'].includes(kind));

// The place a folder lies in: the longest one that leads to it.
export function placeOf(places, path = []) {
  const holds = (place) => place.path.length <= path.length && place.path.every((part, i) => part === path[i]);
  return places.filter(holds).sort((a, b) => b.path.length - a.path.length)[0];
}

// How full a drive is, in percent, or undefined while the computer has not said.
export const usedPercent = ({ free, total } = {}) => total > 0 && free !== undefined ? Math.round((total - free) / total * 100) : undefined;
