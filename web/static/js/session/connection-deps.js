import { proveOffer, checkAnswer, currentRoots } from '../controller-login.js';
import { randomId } from '../env.js';
import { updateID } from '../host-key.js';
import { socket } from '../net.js';

export function connectionDeps(desktop) {
  return {
    socket, Peer: RTCPeerConnection, randomId, pageHandle: updateID,
    async sign(details) {
      const roots = await currentRoots();
      if (!roots) throw new Error('nokey');
      return proveOffer(roots, details);
    },
    async verify(details) {
      const roots = await currentRoots();
      return roots ? checkAnswer(roots, details) : 'bad';
    },
    timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
    ...desktop,
  };
}
