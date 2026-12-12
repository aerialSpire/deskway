// The relay alone carries a session: the browser may only use relay candidates, and the host
// (started with DESKWAY_TEST_RELAY) offers only relays. For TLS, silently drop the
// host's traffic to the server's UDP and TCP TURN port. Opt-in, and run alone
// (`--areas relay`) against a server with no regional relay node online (a session gets the
// main relay and the nearest node, and the TLS check counts the host's relay candidates): set
// up a member with a password, enroll the host, and have the admin issue a fresh reset link.
// Pass the link and password in files.
import { clickSteady } from '../browser-input.mjs';
import { SCREENS, SCREEN_SELECTOR, lit, redeemSetup } from './harness.mjs';

export async function openRelayComputer(p) {
  // The enrolled host may already be connected by the time its card appears.
  const name = "document.querySelector('.card:has(.card-picture:enabled) .card-open:enabled')";
  await p.until(`!!${name}`, 'computer with a desktop');
  await clickSteady(p, name);
  await p.until(SCREENS, 'detail');
}

export const area = {
  name: 'relay',
  needs: [],
  async run(h) {
    const { url, setupLink, password, relayTLS } = h.opts;
    const address = new URL(url);
    if (relayTLS && address.protocol !== 'https:') throw new Error('--relay-tls needs an HTTPS --url');
    const tlsURL = relayTLS ? `turns:${address.hostname}:${address.port || 443}?transport=tcp` : null;
    const p = await h.contextPage();
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
      const P = RTCPeerConnection, tlsURL = ${lit(tlsURL)};
      window.RTCPeerConnection = function (c) {
        const iceServers = tlsURL ? c.iceServers.filter((s) => s.urls.includes(tlsURL)).map((s) => ({ ...s, urls: [tlsURL] })) : c.iceServers;
        if (tlsURL && !iceServers.length) throw new Error('Server did not advertise ' + tlsURL);
        const pc = new P({ ...c, iceServers, iceTransportPolicy: 'relay' });
        if (tlsURL) {
          let offeredAt;
          window.relayCandidateTimes = [];
          const offer = pc.setLocalDescription.bind(pc), add = pc.addIceCandidate.bind(pc);
          pc.setLocalDescription = (d) => { offeredAt = performance.now(); return offer(d); };
          pc.addIceCandidate = (c) => { window.relayCandidateTimes.push(performance.now() - offeredAt); return add(c); };
        }
        return pc;
      };
      window.RTCPeerConnection.prototype = P.prototype;
    }` });
    if (!setupLink) throw new Error('relay requires --setup-link-file for its member account');
    await redeemSetup(p, setupLink, { password });
    await openRelayComputer(p);
    const t0 = Date.now();
    await clickSteady(p, `document.querySelector(${lit(SCREEN_SELECTOR)})`);
    await p.until(`!!s && s.info().connection === 'connected' && s.info().w > 0`, 'video over the relay', 20000);
    h.check('video over the relay', true, `first frame in ${Date.now() - t0} ms`);
    await p.until('s.stats().then(st => st.decoded > 0 && st.input === "open" && st.local && st.remote)', 'video, input and selected route');
    const st = await p.v(`s.stats()`);
    console.log(`      ${JSON.stringify(st)}`);
    h.check('the browser really used a relay', st.local === 'relay');
    if (relayTLS) {
      h.check('the browser used TURN over TLS on the HTTPS port', st.relayProtocol === 'tls');
      const times = await p.v('window.relayCandidateTimes');
      h.check('the host only found the TLS relay with the usual TURN port blocked', times.length === 1);
      const [first] = times;
      // A silent TURN server spends at least six 300 ms waits in its first exchange.
      h.check('the host offered TLS before the blocked TURN attempts timed out', first >= 0 && first < 1800, `${Math.round(first)} ms after offer`);
    }
    h.check('the host really used a relay', st.remote === 'relay');
    h.check('frames keep decoding', st.decoded > 0);
    h.check('the input channel opens over the relay', st.input === 'open');
  },
};
