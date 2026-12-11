const auto = (iceServers) => ({ configuration: { iceServers, iceTransportPolicy: 'all' } });

const relay = (matches, unavailable) => (offered) => {
  const iceServers = offered.flatMap((server) => {
    const urls = [].concat(server.urls).filter(matches);
    return urls.length ? [{ ...server, urls }] : [];
  });
  return iceServers.length ? { configuration: { iceServers, iceTransportPolicy: 'relay' } } : { unavailable };
};

export const connectionMethods = [
  { id: 'standard', path: auto, rate: 'standard' },
  { id: 'steady', path: auto, rate: 'steady' },
  { id: 'loss', path: auto, rate: 'loss' },
  { id: 'relay-udp', path: relay((url) => /^turn:[^?]+\?transport=udp$/i.test(url), 'noUdp'), rate: 'standard' },
  { id: 'relay-tls', path: relay((url) => /^turns:/i.test(url), 'noTls'), rate: 'standard' },
];
export const standardMethod = connectionMethods[0];
export const connectionMethod = (id) => connectionMethods.find((method) => method.id === id);
