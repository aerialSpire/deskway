// Chromium's download manager and media element consume the real file service worker.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { lit, sleep } from './harness.mjs';

async function waitFor(ready, label) {
  const end = Date.now() + 45_000;
  do {
    const result = await ready();
    if (result) return result;
    await sleep(100);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

const hex = (value) => Buffer.from(value, 'hex');

// A tiny seekable VP8 WebM made from a Chromium-encoded keyframe. The worker receives the same
// content on each request, including a byte range sent by a media element.
function webm(frame) {
  const elem = (id, ...parts) => {
    const bytes = Buffer.concat(parts);
    const n = bytes.length < 127 ? 1 : bytes.length < 16383 ? 2 : 3;
    const length = Buffer.alloc(n);
    length.writeUIntBE(bytes.length + 2 ** (7 * n), 0, n);
    return Buffer.concat([hex(id), length, bytes]);
  };
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(4000);
  const info = elem('1549a966', elem('2ad7b1', hex('0f4240')), elem('4489', duration),
    elem('4d80', Buffer.from('Deskway')), elem('5741', Buffer.from('Deskway')));
  const track = elem('ae', elem('d7', hex('01')), elem('73c5', hex('01')), elem('83', hex('01')),
    elem('86', Buffer.from('V_VP8')), elem('23e383', hex('3b9aca00')),
    elem('e0', elem('b0', hex('20')), elem('ba', hex('20'))));
  const clusters = [0, 1000, 2000, 3000].map((time) => {
    const timestamp = Buffer.alloc(2);
    timestamp.writeUInt16BE(time);
    return elem('1f43b675', elem('e7', timestamp), elem('a3', hex('81000080'), frame));
  });
  const header = hex('1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810242858102');
  return Buffer.concat([header, elem('18538067', info, elem('1654ae6b', track), ...clusters)]);
}

export const area = {
  name: 'file-stream',
  needs: [],
  async run(h) {
    const addr = new URL(h.opts.url);
    if (!h.opts.serverExe || addr.hostname !== 'localhost' || addr.protocol !== 'http:' || !addr.port) {
      throw new Error('file-stream needs --url http://localhost:PORT and --server-exe');
    }
    const state = join(h.profile, 'file-stream.json');
    const downloadPath = join(h.profile, 'downloads');
    mkdirSync(downloadPath);
    h.server = spawn(resolve(h.opts.serverExe), ['-listen', '127.0.0.1:' + addr.port, '-data', state],
      { windowsHide: true, stdio: 'ignore' });
    const virtual = addr.origin + '/__deskway_file/v1/expired';
    const missing = await waitFor(() => fetch(virtual).catch(() => null), 'the server');
    h.check('the server excludes virtual file URLs from the shell', missing.status === 404 && missing.headers.get('Cache-Control') === 'no-store');
    const page = await h.newPage();
    await page.eval('navigator.serviceWorker.register("/sw.js").then(() => true)');
    await page.until('!!navigator.serviceWorker.controller', 'file stream worker');
    await (await h.browserPage()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath });

    const size = 65 * 1024 * 1024 + 137;
    const filename = 'Deskway streamed data.bin';
    const expected = Buffer.alloc(size);
    for (let i = 0; i < size; ++i) expected[i] = (i * 31 + (i >>> 16)) & 255;
    const digest = createHash('sha256').update(expected).digest('hex');
    await page.eval(`(async () => {
      const { FileTransfers } = await import('/js/session/file-transfers.js');
      const { FILE_TRANSFER_HEADER: header, FILE_TRANSFER_FRAME: frame, FILE_TRANSFER_WINDOW: windowBytes } =
        await import('/js/proto.js');
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
      const size = ${lit(size)};
      const digest = ${lit(digest)};
      class DownloadPeer extends EventTarget {
        readyState = 'open';
        offset = 0;
        emit(data) { queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data }))); }
        text(t, id, fields) { this.emit('{"t":"' + t + '","id":' + id + fields + '}'); }
        send(data) {
          const m = JSON.parse(data);
          if (m.t === 'download') this.text('ready', m.id, ',"offset":0,"size":' + size);
          else if (m.t === 'start' || m.t === 'ack') {
            while (this.offset < size && this.offset - m.offset < windowBytes) {
              const length = Math.min(frame - header, size - this.offset);
              const output = new ArrayBuffer(header + length);
              const dv = new DataView(output);
              dv.setUint32(0, m.id);
              dv.setBigUint64(4, BigInt(this.offset));
              const bytes = new Uint8Array(output, header);
              for (let i = 0; i < length; ++i) {
                const index = this.offset + i;
                bytes[i] = (index * 31 + (index >>> 16)) & 255;
              }
              this.offset += length;
              this.emit(output);
            }
            if (m.offset === size) this.text('finish', m.id, ',"offset":' + size + ',"sha256":"' + digest + '"');
          } else if (m.t === 'done') this.text('done', m.id, ',"offset":' + size);
          else this.text('error', m.id, ',"why":"io"');
        }
      }
      const transfers = new FileTransfers(null, () => true, () => {}, () => {}, () => {});
      transfers.attach(new DownloadPeer());
      transfers.download([], 'fixture', ${lit(filename)}, ${lit(filename)}, true);
      window.__streamDownload = transfers;
      return true;
    })()`);
    await page.until('window.__streamDownload.jobs[0]?.phase === "ended"', 'verified download', 45000);
    h.check('the transfer verifies its digest before committing the attachment',
      await page.eval('window.__streamDownload.jobs[0].saved === true && !window.__streamDownload.jobs[0].problem'));
    const path = join(downloadPath, filename);
    const downloaded = await waitFor(() => {
      try { return readFileSync(path); } catch { return null; }
    }, 'the saved attachment');
    h.check('65 MiB attachment is written byte for byte', downloaded.equals(expected), String(downloaded.length));

    const image = await page.eval(`(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'blue';
      ctx.fillRect(0, 0, 32, 32);
      return canvas.toDataURL('image/webp').split(',')[1];
    })()`);
    const riff = Buffer.from(image, 'base64');
    const start = riff.indexOf('VP8 ');
    if (start < 0) throw new Error('Chromium did not encode a VP8 frame');
    const video = webm(riff.subarray(start + 8, start + 8 + riff.readUInt32LE(start + 4)));
    const media = await page.eval(`(async () => {
      const { virtualFile } = await import('/js/session/virtual-file.js');
      const data = Uint8Array.from(atob(${lit(video.toString('base64'))}), c => c.charCodeAt(0));
      const ranges = [];
      const token = await virtualFile({ size: data.length, mime: 'video/webm' }, (offset, length) => {
        ranges.push([offset, length]);
        return new ReadableStream({ start(c) {
          c.enqueue(data.slice(offset, offset + length));
          c.close();
        } }).getReader();
      });
      window.__fileMedia = { token, ranges, video: document.createElement('video') };
      const v = window.__fileMedia.video;
      v.preload = 'metadata';
      v.src = token.url;
      document.body.append(v);
      const partial = await fetch(token.url, { headers: { Range: 'bytes=-10' } });
      const invalid = await fetch(token.url, { headers: { Range: 'bytes=99999-' } });
      const suffix = new Uint8Array(await partial.arrayBuffer());
      return { url: token.url, partial: partial.status, invalid: invalid.status,
        suffix: suffix.every((b, i) => b === data[data.length - 10 + i]) && suffix.length === 10 };
    })()`);
    h.check('suffix and unsatisfiable HTTP ranges', media.partial === 206 && media.invalid === 416 && media.suffix);
    await page.until('window.__fileMedia.video.readyState >= 1', 'video metadata');
    await page.eval(`(() => { const v = window.__fileMedia.video; v.currentTime = 2.5; })()`);
    await page.until('!window.__fileMedia.video.seeking && window.__fileMedia.video.currentTime >= 2.49', 'seek in streamed video');
    h.check('Chromium seeks in the streamed video', await page.eval('window.__fileMedia.ranges.length >= 2'));
    const other = await h.newPage();
    await other.until('!!navigator.serviceWorker.controller', 'second controlled page');
    const denied = await other.eval(`fetch(${lit(media.url)}).then(r => r.status)`);
    h.check('a different client cannot fetch a media token', denied === 404);
    const keys = await page.eval('caches.open("deskway-shell").then(c => c.keys()).then(keys => keys.map(k => k.url))');
    h.check('the shell cache excludes streamed files', !keys.some((key) => key.includes('/__deskway_file/')));
    await page.eval('window.__fileMedia.token.revoke()');
    await h.closePage(other);

    // Use the real Files view with a deterministic peer so layout checks need no console session.
    const folder = ['C:', 'Users', 'Test user', 'Project files'].map((part) => Buffer.from(part).toString('base64url'));
    const entry = { name: 'bm90ZXMudHh0', kind: 'file', size: 192 };
    const replies = {
      legacy: lit({ t: 'listing', path: folder, entries: [entry] }),
      places: lit({ t: 'places', items: [] }),
      listing: lit({ t: 'listing', dir: { path: folder, stamp: 'folder' }, count: 1, roots: false,
        rows: [{ entry, stamp: 'file', preview: 'text' }], volume: { label: 'C:', free: 123, total: 456 } }),
    };
    await page.eval(`(async () => {
      const { FilesView } = await import('/js/session/files-view.js');
      const replies = ${lit(replies)};
      class Channel extends EventTarget {
        constructor(label) { super(); this.label = label; this.readyState = 'open'; }
        send(data) {
          const m = JSON.parse(data);
          const reply = this.label === 'browse' ? replies.legacy : replies[m.t === 'places' ? 'places' : 'listing'];
          const wire = this.label === 'browse' ? reply : reply.slice(0, -1) + ',"r":' + Number(m.r) + '}';
          queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: wire })));
        }
        close() { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); }
      }
      const view = new FilesView({ connected: true, hasCap: () => true, firstContent() {} }, { ready: true, next() {} });
      const surface = document.createElement('div');
      surface.className = 'session files-session';
      surface.append(view.el);
      document.querySelector('#app').replaceChildren(surface);
      view.attach(new Channel('browse'));
      view.applyManagerCaps({ createDataChannel(label) {
        const channel = new Channel(label);
        queueMicrotask(() => channel.dispatchEvent(new Event('open')));
        return channel;
      } });
      view.show(true);
      return true;
    })()`);
    await page.until('!!document.querySelector(".files-foot:not([hidden])")', 'enhanced Files view');
    for (const width of [1280, 390]) {
      await page.metrics(width, 840);
      const fits = await page.eval(`(() => {
        const bar = document.querySelector('.files-bar');
        const path = bar.querySelector('.files-path');
        return bar.scrollWidth <= bar.clientWidth + 1 && path.offsetWidth > 0 &&
          [...bar.querySelectorAll('button:not([hidden])')].filter(b => b.offsetWidth && !path.contains(b)).every(b =>
            b.getBoundingClientRect().left >= 0 && b.getBoundingClientRect().right <= innerWidth);
      })()`);
      h.check(`the Files bar fits at ${width} px with a fixture peer`, fits);
      const selected = await page.eval(`(() => {
        const check = document.querySelector('.files-check');
        if (!check || check.getBoundingClientRect().width === 0) return false;
        check.click();
        const selection = document.querySelector('.files-selbar');
        const buttons = [...selection.querySelectorAll('button')];
        const fits = !selection.hidden && buttons.length === 5 && buttons.every((button) => {
          const bounds = button.getBoundingClientRect();
          return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth + 1;
        });
        check.click();
        return fits && selection.hidden;
      })()`);
      h.check(`the checkbox and all five selection actions fit at ${width} px`, selected);
    }
    await h.closePage(page);
  },
};
