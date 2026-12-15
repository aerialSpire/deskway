// A controlled page owns the byte source. Each HTTP request gets a separate reader.
const ROUTE = '/__deskway_file/v1/';
const TIMEOUT = 5_000;

function fileStreamWorker(api = globalThis) {
  return api.navigator?.serviceWorker;
}

export async function supportsFileStreams(api = globalThis) {
  const worker = fileStreamWorker(api)?.controller;
  if (!worker) return false;
  const { port1, port2 } = new api.MessageChannel();
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), TIMEOUT);
      port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        resolve(data?.t === 'deskway-file-v1');
      };
      try { worker.postMessage({ t: 'deskway-file-probe' }, [port2]); }
      catch { clearTimeout(timer); resolve(false); }
    });
  } finally {
    port1.close();
  }
}

export async function virtualFile({ size, mime, attachment, once = false }, open, api = globalThis) {
  const workers = fileStreamWorker(api);
  const worker = workers?.controller;
  if (!worker) throw new Error('File stream worker unavailable');
  const token = Array.from(api.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const { port1, port2 } = new api.MessageChannel();
  const sources = new Map();
  let closed = false;
  const dispose = (revoke = true) => {
    if (closed) return;
    closed = true;
    if (revoke) port1.postMessage({ t: 'revoke' });
    port1.close();
    workers.removeEventListener('controllerchange', dispose);
    for (const source of sources.values()) void source.then((reader) => reader.cancel()).catch(() => {});
    sources.clear();
  };
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('File stream worker timed out')), TIMEOUT);
      port1.onmessage = ({ data }) => {
        clearTimeout(timeout);
        if (data?.t === 'registered') resolve();
        else reject(new Error('File stream registration refused'));
      };
      try { worker.postMessage({ t: 'deskway-file-v1', token, size, mime, attachment, once }, [port2]); }
      catch (error) { clearTimeout(timeout); reject(error); }
    });
    if (worker !== workers.controller) throw new Error('File stream worker changed');
  } catch (error) {
    dispose();
    throw error;
  }
  workers.addEventListener('controllerchange', dispose);
  port1.onmessage = async ({ data: m }) => {
    if (closed) return;
    if (m.t === 'open') {
      const source = Promise.resolve().then(() => open(m.offset, m.length));
      source.catch(() => {});
      sources.set(m.id, source);
      return;
    }
    const source = sources.get(m.id);
    if (!source) return;
    const remove = () => {
      sources.delete(m.id);
      if (once) dispose(false);
    };
    try {
      const reader = await source;
      if (sources.get(m.id) !== source) return;
      if (m.t === 'cancel') {
        remove();
        await reader.cancel();
      } else if (m.t === 'pull') {
        const { value, done } = await reader.read();
        if (sources.get(m.id) !== source) return;
        if (done) {
          port1.postMessage({ t: 'end', id: m.id });
          remove();
        } else {
          // The transfer may still be hashing this view or sharing its frame buffer.
          const bytes = value.slice().buffer;
          port1.postMessage({ t: 'data', id: m.id, bytes }, [bytes]);
        }
      }
    } catch {
      if (sources.get(m.id) !== source) return;
      port1.postMessage({ t: 'error', id: m.id });
      remove();
      void source.then((reader) => reader.cancel()).catch(() => {});
    }
  };
  return { url: ROUTE + token, revoke: dispose };
}

export async function attachmentWriter(name, size) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const source = readable.getReader();
  let timer;
  const stream = await virtualFile({
    size, mime: 'application/octet-stream', attachment: name, once: true,
  }, () => {
    clearTimeout(timer);
    return source;
  });
  timer = setTimeout(() => {
    void source.cancel(new Error('Download did not start')).catch(() => {});
    stream.revoke();
  }, 30_000);
  const link = document.createElement('a');
  link.href = stream.url;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.name = link.target = stream.url.split('/').at(-1);
  document.body.append(frame);
  link.click();
  let written = 0;
  let last;
  const clean = () => {
    clearTimeout(timer);
    frame.remove();
  };
  return {
    async write(bytes) {
      if (last) await writer.write(last);
      written += bytes.length;
      if (size === undefined || written === size) last = bytes;
      else await writer.write(bytes);
    },
    async close() {
      try {
        if (last) await writer.write(last);
        await writer.close();
        return { browserDownload: true };
      } finally {
        // The browser owns the download after it has consumed the response.
        setTimeout(clean, 1000);
      }
    },
    async abort() {
      stream.revoke();
      clean();
      await writer.abort();
    },
  };
}
