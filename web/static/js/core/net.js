// The server: its HTTP API, the signaling socket, and the ICE servers it hands out.
import { PROTOCOL_VERSION, Signal } from './proto.js';

let unauthorized = () => {};
let loginId;

// What happens when the server says this browser is no longer signed in.
export function onUnauthorized(fn) { unauthorized = fn; }
export function setClientLogin(id) { loginId = id; }

// The sign-in page is already showing, so callers say nothing about this error.
const signedOutError = () => Object.assign(new Error('unauthorized'), { signedOut: true });
export const signedOut = (err) => !!(err && err.signedOut);

export async function api(method, path, body) {
  // URL parsing resolves even percent-encoded dot segments before sending the request.
  if (typeof path !== 'string' || !path.startsWith('/api/') || /[\\#\x00-\x20]/.test(path)
      || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path.split('?', 1)[0])) {
    throw new TypeError('Invalid API path');
  }
  const sentAs = loginId;
  const headers = new Headers();
  if (body) headers.set('Content-Type', 'application/json');
  if (sentAs) headers.set('X-Deskway-Login', sentAs);
  const res = await fetch('/api/' + path.slice(5), {
    mode: 'same-origin',
    redirect: 'error',
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && path !== '/api/login') {
    if (sentAs && loginId === sentAs) unauthorized();
    throw signedOutError();
  }
  return res;
}

// The signaling socket. It reconnects by itself (backing off up to 15 s) until closed, and
// keeps messages sent while it is down. `onDown` is called only when an outage lasts: a blip
// that heals within two seconds is not worth a message.
class Signaling {
  constructor() {
    this.ws = null;
    this.wanted = false;
    this.delay = 1000;
    this.retryTimer = null;
    this.staleTimer = null;
    this.pending = [];
    this.onMessage = () => {};
    this.onUp = () => {};
    this.onDown = () => {};
  }

  connect() {
    this.wanted = true;
    clearTimeout(this.retryTimer);
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const query = new URLSearchParams({ v: PROTOCOL_VERSION });
    if (loginId) query.set('login_id', loginId);
    const ws = new WebSocket(`${scheme}//${location.host}/ws/client?${query}`);
    this.ws = ws;
    ws.onopen = () => {
      this.delay = 1000;
      clearTimeout(this.staleTimer);
      ws.send(JSON.stringify({ type: Signal.HELLO, version: PROTOCOL_VERSION, caps: [] }));
      this.onUp();
      for (const m of this.pending.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.onMessage(JSON.parse(e.data));
    };
    ws.onclose = () => {
      if (!this.wanted || this.ws !== ws) return;
      clearTimeout(this.staleTimer);
      this.staleTimer = setTimeout(() => this.onDown(), 2000);
      this.retryTimer = setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.delay * 2, 15000);
    };
  }

  // A page back at the front (a phone woken, a tab returned to) may hold a socket the network
  // dropped while it slept: the browser can take minutes to notice, and until then nothing the
  // server sends arrives (a device asking to be let in). This starts afresh, quietly (no outage
  // is shown); the new socket's hello brings everything again, and a session claims itself back.
  renew() {
    if (!this.wanted) return;
    const old = this.ws;
    clearTimeout(this.retryTimer);
    clearTimeout(this.staleTimer);
    this.delay = 1000;
    this.connect();
    if (old) old.close();
  }

  close() {
    this.wanted = false;
    clearTimeout(this.retryTimer);
    clearTimeout(this.staleTimer);
    this.pending.length = 0;
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close();
  }

  isOpen() { return !!this.ws && this.ws.readyState === WebSocket.OPEN; }

  send(m) {
    if (this.isOpen()) this.ws.send(JSON.stringify(m));
    else this.pending.push(m);
  }

  // Only sent while open: the next open sends it again anyway.
  sendNow(m) { if (this.isOpen()) this.ws.send(JSON.stringify(m)); }
}

export const socket = new Signaling();
