const prefix = 'deskway-client-';
const versioned = /^\/v\/([0-9a-f]{12})\//;
const active = '/.deskway/active';
const complete = '/.deskway/complete';
const clientKey = (id) => '/.deskway/clients/' + id;

export const assetVersion = (url) => versioned.exec(url.pathname)?.[1];
export const assetPath = (version, name) => `/v/${version}/${name}`;
export const clientCache = (version) => caches.open(prefix + version);
export const matchAsset = (version, request) => caches.match(request, { cacheName: prefix + version });
export const isComplete = (cache) => cache.match(complete);
export const markComplete = (cache) => cache.put(complete, new Response());
export const activateClient = (cache) => cache.put(active, new Response(String(Date.now())));
export const pinClient = (cache, id) => cache.put(clientKey(id), new Response());
export const unpinClient = (cache, id) => cache.delete(clientKey(id));

async function versions() {
  return (await caches.keys()).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
}

async function activations() {
  return Promise.all((await versions()).map(async (version) => {
    const cache = await clientCache(version);
    const response = await cache.match(active);
    return { version, time: response ? Number(await response.text()) : 0, cache };
  }));
}

export async function activeClient() {
  const kept = (await activations()).filter(({ time }) => time);
  return kept.sort((a, b) => b.time - a.time)[0];
}

export async function pinnedClient(id) {
  if (!id) return;
  for (const version of (await versions()).reverse()) {
    const cache = await clientCache(version);
    if (await cache.match(clientKey(id))) return { version, cache };
  }
}

// Only an activated version can supersede another. A staged update can still be selected.
export async function retireClients(windows) {
  const builds = await activations();
  const newest = Math.max(...builds.map(({ time }) => time));
  const live = new Set(windows.map(({ id }) => id));
  for (const { version, time, cache } of builds) {
    if (!time) continue;
    const pins = (await cache.keys()).filter(({ url }) => new URL(url).pathname.startsWith(clientKey('')));
    const expired = pins.filter(({ url }) => !live.has(new URL(url).pathname.slice(clientKey('').length)));
    if (time < newest && expired.length === pins.length) await caches.delete(prefix + version);
    else await Promise.all(expired.map((pin) => cache.delete(pin)));
  }
}
