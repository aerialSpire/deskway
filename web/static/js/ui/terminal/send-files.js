// Files for a terminal: uploaded to the computer's cache, then their paths typed in one go once all have arrived. A
// touch terminal (touch-terminal.js) and a pane worked with the mouse (tools/terminal/input.js) both send this way.
//
// Public surface: sendFilesTo({ access, os, current, paste }, prepared, { cancel, finish, task, signal }).
import { t } from '../../core/i18n.js';
import { typedPath } from './terminal-path.js';

let namePrefix;
let sequence = 0;

// Distinct names across batches in the same second: pictures by the time, any other file keeps its name after it.
function cacheFiles(prepared) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const prefix = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
    + `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  if (prefix !== namePrefix) {
    namePrefix = prefix;
    sequence = 0;
  }
  return prepared.map(({ blob, ext, file }) => file
    ? new File([file], `${prefix}-${++sequence}-${file.name}`, { type: file.type })
    : new File([blob], `${prefix}-${++sequence}.${ext}`, { type: blob.type }));
}

// `access`: the computer's Files view and transfers; `current()`: the terminal still wants them; `paste(paths)`.
export async function sendFilesTo({ access, os, current, paste }, prepared, { cancel, finish, task, signal }) {
  const { files, transfers } = access;
  const { manager } = files;
  const { dir, absolute } = await manager.request('image_cache', {}, 'image_cache_dir');
  if (signal.aborted) return;
  if (!current() || files.manager !== manager) throw new Error();
  const items = cacheFiles(prepared);
  const separator = os === 'windows' ? '\\' : '/';
  const paths = items.map(({ name }) => typedPath(absolute + separator + name)).join(' ');
  const stop = () => transfers.cancelBatch(batch);
  const end = (detail, tone) => {
    signal.removeEventListener('abort', stop);
    return finish(detail, tone);
  };
  let done = 0;
  const batch = { complete: (problem) => {
    if (signal.aborted) return;
    if (problem) {
      if (problem === 'cancelled') cancel();
      else if (end(t('terminal.filesUploadFailed'), 'bad')) stop();
      return;
    }
    const detail = t('terminal.filesUploadProgress', { done: ++done, total: items.length });
    if (done < items.length) { task.update(detail); return; }
    if (end(t('terminal.filesSent'), 'ok') && current()) paste(paths);
  } };
  signal.addEventListener('abort', stop, { once: true });
  transfers.uploadTree(items.map((file) => ({ file, path: dir.path, stamp: dir.stamp })), batch);
}
