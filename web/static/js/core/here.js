// One socket-local mark for the whole page (docs/session-lifecycle.md).
// The host can recognize a direct session even when ICE hides all names.
// Before connecting, mDNS can supply an earlier hint.
import { socket } from './net.js';
import { Signal } from './proto.js';

// The names, once gathered. They exist while the peer connection that made them does, so it
// stays open with the page.
let gathering;
let generation = 0;
let pc = null;
let on = true;

// Keep only local names from host candidates. Numeric addresses stay in the browser.
async function gather() {
  const found = new Set();
  try {
    pc = new RTCPeerConnection();
    pc.createDataChannel('here');
    const done = new Promise((resolve) => {
      const timer = setTimeout(resolve, 3000);
      pc.onicecandidate = ({ candidate }) => {
        if (!candidate) { clearTimeout(timer); resolve(); return; }
        if (candidate.type && candidate.type !== 'host') return;
        const address = candidate.address || candidate.candidate?.split(/\s+/)[4];
        const name = address?.toLowerCase().replace(/\.$/, '');
        if (/^[a-z0-9-]{1,63}\.local$/.test(name)) found.add(name);
      };
    });
    await pc.setLocalDescription(await pc.createOffer());
    await done;
  } catch {
    // No WebRTC here: nothing to say.
  }
  if (!found.size) {
    pc?.close();
    pc = null;
  }
  return [...found].slice(0, 8);
}

// Says where this browser runs, on every new socket: the server forgets it with the old one.
export async function locate() {
  if (!on) return;
  const current = ++generation;
  const report = names => socket.sendNow({ type: Signal.LOCATE, where: ['direct', ...names] });
  // Do not wait for ICE to opt in. A workspace can already be connected.
  report([]);
  const names = await (gathering ??= gather());
  if (!on || generation !== current) return;
  if (names.length) report(names);
  else gathering = undefined;
}

// Whether this page says where it runs (it does unless told otherwise: the e2e tests, whose
// browser runs on the computer they test); off says it runs nowhere known.
export function locating(yes) {
  on = yes;
  if (yes) locate();
  else {
    generation++;
    socket.sendNow({ type: Signal.LOCATE, where: [] });
  }
}
