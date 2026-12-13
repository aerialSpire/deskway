import { proveOffer, checkAnswer, currentRoots } from '../core/controller-login.js';
import { connectionMethod, standardMethod } from './connection-methods.js';
import { randomId, store } from '../core/env.js';
import { updateID } from '../core/host-key.js';
import { socket } from '../core/net.js';

export function connectionDeps(desktop) {
  return {
    socket, Peer: RTCPeerConnection, randomId, pageHandle: updateID,
    chosenMethod: (device) => connectionMethod(store.get(`deskway.method.${device}`)) ?? standardMethod,
    rememberMethod: (device, id) => store.set(`deskway.method.${device}`, id),
    async sign(details) {
      const roots = await currentRoots();
      if (!roots) throw new Error('nokey');
      return proveOffer(roots, details);
    },
    async verify(details) {
      const roots = await currentRoots();
      return roots ? checkAnswer(roots, details) : 'bad';
    },
    timers: { now: Date.now, set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
    ...desktop,
  };
}
