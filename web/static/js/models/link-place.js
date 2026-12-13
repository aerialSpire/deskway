// Where a link from a terminal opens unless asked: an address only the computer reaches (itself, its private network,
// a name without a domain) on the computer, the rest on this device. Pure.
export function linkPlace(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '0.0.0.0') return 'computer';
  const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number);
  if (v4) {
    const [a, b] = v4;
    const own = a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
    return own ? 'computer' : 'device';
  }
  if (host.includes(':')) return host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) ? 'computer' : 'device';
  return host.includes('.') ? 'device' : 'computer';
}
