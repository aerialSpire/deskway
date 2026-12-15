import { attachmentWriter, supportsFileStreams } from './virtual-file.js';

// A bounded fallback for pages without a controlling file stream worker.
export const DOWNLOAD_LIMIT = 64 * 1024 * 1024;

// All fallback writers in this tab share the budget until saved or dismissed.
let pendingBytes = 0;

export async function chooseDownload(name, api = globalThis, { stream = true, shareSize } = {}) {
  const nav = api.navigator;
  if (typeof api.showSaveFilePicker !== 'function' && shareSize !== undefined && shareSize <= DOWNLOAD_LIMIT
      && typeof api.File === 'function' && typeof nav?.share === 'function' && typeof nav.canShare === 'function') {
    return memoryDownload(name, (blob, save) => {
      const ext = name.split('.').at(-1).toLowerCase();
      const files = [new api.File([blob], name, { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) })];
      if (!nav.canShare({ files })) return;
      return async () => {
        try {
          await nav.share({ files });
          return 'done';
        } catch (error) {
          if (error.name !== 'AbortError') return save();
        }
      };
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
            // Keep this version of the file. Never reopen an overwritten path.
            let file;
            try { file = await handle.getFile(); }
            catch { return {}; }
            return { localFile: async () => {
              await file.slice(0, 1).arrayBuffer();
              return file;
            } };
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
      if (size > DOWNLOAD_LIMIT - pendingBytes) return null;
      const parts = [];
      let received = 0;
      const release = () => {
        pendingBytes -= received;
        received = 0;
        parts.length = 0;
      };
      return {
        write: (bytes) => {
          if (pendingBytes + bytes.length > DOWNLOAD_LIMIT) throw new Error('limit');
          pendingBytes += bytes.length;
          received += bytes.length;
          parts.push(bytes);
        },
        close: () => {
          const blob = new Blob(parts, { type: 'application/octet-stream' });
          parts.length = 0;
          const download = () => { save(blob, name); return 'browser'; };
          return { save: download, localFile: () => blob, photos: shareImage?.(blob, download), release };
        },
        async abort() { release(); },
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
