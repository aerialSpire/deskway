// Upload prepared images to the computer's cache and paste the paths together after the last upload.
import { fmtSize, t } from '../../core/i18n.js';
import { percent } from '../progress.js';
import { typedPath } from './terminal-path.js';

let namePrefix;
let sequence = 0;

// Distinct names across batches in the same second: number images in order.
function cacheImages(prepared) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const prefix = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
    + `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  if (prefix !== namePrefix) {
    namePrefix = prefix;
    sequence = 0;
  }
  return prepared.map(({ blob, ext }) => new File([blob], `${prefix}-${++sequence}.${ext}`, { type: blob.type }));
}

// `access`: the computer's Files view and transfers; `current()`: the terminal still wants them; `paste(paths)`.
export async function sendImagesTo({ access, os, current, paste }, prepared, { cancel, finish, task, signal }) {
  const { files, transfers } = access;
  const { manager } = files;
  const { dir, absolute } = await manager.request('image_cache', {}, 'image_cache_dir');
  if (signal.aborted) return;
  if (!current() || files.manager !== manager) throw new Error();
  const items = cacheImages(prepared);
  const separator = os === 'windows' ? '\\' : '/';
  const paths = items.map(({ name }) => typedPath(absolute + separator + name)).join(' ');
  const stop = () => transfers.cancelBatch(batch);
  const end = (detail, tone) => {
    signal.removeEventListener('abort', stop);
    return finish(detail, tone);
  };
  const total = items.reduce((sum, file) => sum + file.size, 0);
  let done = 0, completedBytes = 0, lastPercent;
  function progress(offset) {
    const bytes = completedBytes + offset;
    const pct = percent(bytes, total);
    if (pct === lastPercent || signal.aborted) return;
    lastPercent = pct;
    task.update(t('files.transfer.upload', { name: fmtSize(bytes) + ' / ' + fmtSize(total) }), bytes, total);
  }
  const batch = { grouped: true, progress, complete: (problem) => {
    if (signal.aborted) return;
    if (problem) {
      if (problem === 'cancelled') cancel();
      else if (end(t('terminal.imageUploadFailed'), 'bad')) stop();
      return;
    }
    completedBytes += items[done++].size;
    if (done < items.length) {
      task.update(t('terminal.imageUploadProgress', { done, total: items.length }), completedBytes, total);
      return;
    }
    if (end(t('terminal.imageSent'), 'ok') && current()) paste(paths);
  } };
  signal.addEventListener('abort', stop, { once: true });
  progress(0);
  transfers.uploadTree(items.map((file) => ({ file, path: dir.path, stamp: dir.stamp })), batch);
}
