/* global self */
// One page supplies bytes on demand. The worker has neither a host connection nor credentials.
export const FILE_PREFIX = '/__deskway_file/';
const FILE_ROUTE = FILE_PREFIX + 'v1/';
const FILE_TOKENS = new Map();
const FILE_IDLE = 30_000;
const FILE_CHUNK = 64 * 1024;

function dropFile(token) {
  const entry = FILE_TOKENS.get(token);
  if (!entry) return;
  FILE_TOKENS.delete(token);
  clearTimeout(entry.timer);
  for (const stream of entry.streams.values()) stream.reject(new Error('File stream closed'));
  entry.port.close();
}

self.addEventListener('message', (event) => {
  const m = event.data;
  const port = event.ports[0];
  if (m?.t === 'deskway-file-probe' && port) {
    port.postMessage({ t: 'deskway-file-v1' });
    port.close();
    return;
  }
  if (m?.t !== 'deskway-file-v1' || !port) return;
  const owner = event.source?.id;
  const validSize = Number.isSafeInteger(m.size) && m.size >= 0;
  const validType = /^(?:application\/(?:octet-stream|pdf|zip)|(?:video|audio)\/[a-z0-9.+-]+)$/.test(m.mime);
  if (!owner || !/^[0-9a-f]{32}$/.test(m.token) || FILE_TOKENS.has(m.token) ||
      FILE_TOKENS.size >= 64 || !validType || (!validSize && !(m.size === undefined && m.attachment))) {
    port.postMessage({ t: 'rejected' });
    port.close();
    return;
  }
  const entry = { ...m, owner, port, streams: new Map(), next: 0 };
  FILE_TOKENS.set(m.token, entry);
  const expire = (ms) => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => dropFile(m.token), ms);
  };
  expire(FILE_IDLE);
  entry.touch = () => expire(5 * 60_000);
  port.onmessage = ({ data }) => {
    if (data?.t === 'revoke') return dropFile(m.token);
    if (data?.t !== 'data' && data?.t !== 'end' && data?.t !== 'error') return;
    entry.streams.get(data.id)?.reply(data);
  };
  port.postMessage({ t: 'registered' });
});

function fileRange(header, size) {
  if (header === null) return { offset: 0, length: size };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || !size || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!suffix) return null;
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }
  const offset = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return offset <= end ? { offset, length: end - offset + 1 } : null;
}

function fileStream(entry, range, signal) {
  const id = ++entry.next;
  let pending;
  let closed = false;
  let remaining = range.length;
  let controller;
  const finish = (error, notify) => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', cancel);
    entry.streams.delete(id);
    clearTimeout(pending?.timer);
    if (error) {
      controller?.error(error);
      pending?.reject(error);
    }
    if (notify) entry.port.postMessage({ t: 'cancel', id });
    if (entry.once) dropFile(entry.token);
  };
  const cancel = () => finish(new Error('File request cancelled'), true);
  const stream = new ReadableStream({
    start(c) { controller = c; },
    pull(c) {
      return new Promise((resolve, reject) => {
        pending = { resolve, reject, timer: setTimeout(() => finish(new Error('File response timed out'), true), FILE_IDLE) };
        entry.port.postMessage({ t: 'pull', id });
      }).then((reply) => {
        if (closed) return;
        if (reply.t === 'end' && (remaining === undefined || remaining === 0)) {
          c.close();
          finish(null, false);
        } else if (reply.t === 'data' && reply.bytes instanceof ArrayBuffer && reply.bytes.byteLength &&
            reply.bytes.byteLength <= FILE_CHUNK && (remaining === undefined || reply.bytes.byteLength <= remaining)) {
          if (remaining !== undefined) remaining -= reply.bytes.byteLength;
          c.enqueue(new Uint8Array(reply.bytes));
        } else finish(new Error('Invalid file stream'), true);
      });
    },
    cancel() { finish(null, true); },
  }, { highWaterMark: 0 });
  entry.streams.set(id, {
    reject: (error) => finish(error, false),
    reply(reply) {
      if (!pending) return;
      clearTimeout(pending.timer);
      pending.resolve(reply);
      pending = null;
      entry.touch();
    },
  });
  entry.port.postMessage({ t: 'open', id, ...range });
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  return stream;
}

export function fileResponse(event, url) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  const token = url.pathname.startsWith(FILE_ROUTE) ? url.pathname.slice(FILE_ROUTE.length) : '';
  const entry = FILE_TOKENS.get(token);
  if (!entry || event.request.method !== 'GET' || url.search ||
      (entry.once ? entry.used || event.request.mode !== 'navigate' : event.clientId !== entry.owner)) {
    return new Response(null, { status: 404, headers });
  }
  const rangeHeader = event.request.headers.get('Range');
  if (!entry.once) headers.set('Accept-Ranges', 'bytes');
  const range = fileRange(entry.once ? null : rangeHeader, entry.size);
  if (!range) {
    headers.set('Content-Range', `bytes */${entry.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (entry.streams.size >= 4) return new Response(null, { status: 429, headers });
  if (entry.once) entry.used = true;
  entry.touch();
  headers.set('Content-Type', entry.mime);
  if (entry.attachment) {
    try {
      headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(entry.attachment).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`);
    } catch {
      headers.set('Content-Disposition', 'attachment');
    }
  }
  if (range.length !== undefined) headers.set('Content-Length', range.length);
  if (!entry.once && rangeHeader !== null) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${entry.size}`);
  }
  const body = fileStream(entry, range, event.request.signal);
  const status = !entry.once && rangeHeader !== null ? 206 : 200;
  // A zero-byte attachment must wait for the verified end before publishing its headers.
  if (entry.attachment && range.length === 0) {
    return body.getReader().read().then(() => new Response(null, { headers, status }));
  }
  return new Response(body, { headers, status });
}
