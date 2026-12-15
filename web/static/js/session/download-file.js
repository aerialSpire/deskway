import { attachmentWriter, supportsFileStreams } from './virtual-file.js';

// A bounded fallback for pages without a controlling file stream worker.
export const DOWNLOAD_LIMIT = 64 * 1024 * 1024;

export async function chooseDownload(name, api = globalThis, { stream = true, shareSize } = {}) {
  const nav = api.navigator;
  if (typeof api.showSaveFilePicker !== 'function' && shareSize !== undefined && shareSize <= DOWNLOAD_LIMIT
      && typeof api.File === 'function' && typeof nav?.share === 'function' && typeof nav.canShare === 'function') {
    return memoryDownload(name, (blob, save) => {
      const ext = name.split('.').at(-1).toLowerCase();
      const files = [new api.File([blob], name, { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) })];
      if (!nav.canShare({ files })) return;
      return () => nav.share({ files }).catch((error) => {
        if (error.name !== 'AbortError') save();
      });
    });
  }
  if (typeof api.showSaveFilePicker === 'function' && nav?.userActivation?.isActive !== false) {
    // Invoke the picker in the menu click. Open the writer only when this job reaches the front.
    const handle = await api.showSaveFilePicker({ suggestedName: name });
    return {
      async open() {
        const stream = await handle.createWritable();
        return {
          write: (bytes) => stream.write(bytes),
          async close() {
            await stream.close();
            return { localFile: () => handle.getFile() };
          },
          abort: () => stream.abort(),
        };
      },
    };
  }
  if (stream && await supportsFileStreams(api)) {
    return { open: (size) => attachmentWriter(name, size) };
  }
  return memoryDownload(name);
}

function memoryDownload(name, shareImage) {
  return {
    limit: DOWNLOAD_LIMIT,
    open(size, save = saveBlob) {
      if (size > DOWNLOAD_LIMIT) return null;
      const parts = [];
      let received = 0;
      return {
        write: (bytes) => {
          received += bytes.length;
          if (received > DOWNLOAD_LIMIT) throw new Error('limit');
          parts.push(bytes);
        },
        close: () => {
          const blob = new Blob(parts, { type: 'application/octet-stream' });
          parts.length = 0;
          const download = () => save(blob, name);
          return { save: download, localFile: () => blob, photos: shareImage?.(blob, download) };
        },
        abort: () => { parts.length = 0; },
      };
    },
  };
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name || 'file';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
