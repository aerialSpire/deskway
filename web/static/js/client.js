import { activeClient, activateClient, assetPath, assetVersion, clientCache, isComplete, markComplete } from './core/client-cache.js';
import { pickLanguage } from './core/language.js';
import { preparePage } from './page-head.js';

const version = assetVersion(new URL(import.meta.url));
const entry = new URL('./main.js', import.meta.url);
const graphName = 'client-build.json';
let current, secondary, updateUI, update, checked;
let worker, refreshColor;
let updating = false;

function describeProgress(title, percent = 0, retry) {
  const dialog = document.getElementById('client-progress');
  const texts = JSON.parse(document.getElementById('client-texts').textContent);
  const lang = pickLanguage();
  const words = texts[lang] ?? texts.en;
  const bar = dialog.querySelector('progress');
  const output = dialog.querySelector('output');
  const button = dialog.querySelector('button');
  dialog.lang = lang;
  dialog.querySelector('#client-progress-title').textContent = words[title];
  bar.value = percent;
  output.value = percent + '%';
  bar.hidden = output.hidden = Boolean(retry);
  button.hidden = !retry;
  button.textContent = words['common.retry'];
  button.onclick = retry;
  if (!dialog.open) {
    if (updating) dialog.showModal();
    else dialog.show();
  }
  if (retry) button.focus();
}

class MissingBuild extends Error {}
export class DownloadError extends Error {}

function showFailure(error) {
  describeProgress(error instanceof DownloadError ? 'boot.downloadFailed' : 'boot.startFailed', 0, () => retryClient());
}

export async function retryFetch(url, keep, options) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { ...options, ...(attempt && { cache: 'reload' }) });
      if (response.status === 404 && url.startsWith('/v/')) throw new MissingBuild(url);
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      return await keep(response);
    } catch (error) {
      if (error instanceof MissingBuild) throw error;
      if (attempt === 2) throw new DownloadError(error.message, { cause: error });
    }
  }
}

function buildFrom(cache, graph) {
  const texts = Object.assign({}, ...Object.values(graph.texts));
  return { cache, graph, files: { ...graph.first, ...graph.later, ...texts } };
}

async function openCurrent() {
  const cache = await clientCache(version);
  const url = assetPath(version, graphName);
  const kept = await cache.match(url);
  const graph = kept ? await kept.json() : await retryFetch(url, async (response) => {
    const graph = await response.clone().json();
    await cache.put(url, response);
    return graph;
  });
  return buildFrom(cache, graph);
}

// Fetch exposes decoded bodies. Each completed body contributes its encoded size from the
// server's graph, including the full size of an unchanged font or image.
async function fill(build, files, progress) {
  const { cache, graph } = build;
  const entries = await Promise.all(Object.entries(files).map(async ([name, size]) => {
    const url = assetPath(graph.version, name);
    return { url, size, kept: await cache.match(url) };
  }));
  if (entries.every(({ kept }) => kept)) return;
  const total = entries.reduce((sum, { size }) => sum + size, 0);
  let done = entries.reduce((sum, { kept, size }) => sum + (kept ? size : 0), 0);
  const report = () => progress?.(Math.floor(done * 100 / total));
  report();
  const results = await Promise.allSettled(entries.map(async ({ url, size, kept }) => {
    if (kept) return;
    await retryFetch(url, (response) => cache.put(url, response));
    done += size;
    report();
  }));
  const failed = results.find(({ reason }) => reason instanceof MissingBuild) ?? results.find(({ status }) => status === 'rejected');
  if (failed) throw failed.reason;
}

const locked = (build, run) => navigator.locks.request('deskway-client-' + build.graph.version, run);

async function complete(build, progress) {
  return locked(build, async () => {
    if (await isComplete(build.cache)) return;
    await fill(build, build.files, progress);
    await markComplete(build.cache);
  });
}

function registerWorker() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  return sw.register('/sw.js', { type: 'module', updateViaCache: 'none' }).then(() => sw.ready).catch(() => {});
}

async function pin() {
  await worker;
  const sw = navigator.serviceWorker;
  if (!sw?.controller) return;
  const channel = new MessageChannel();
  const reply = new Promise((resolve) => {
    const timer = setTimeout(resolve, 1000);
    channel.port1.onmessage = () => { clearTimeout(timer); resolve(); };
  });
  sw.controller.postMessage({ type: 'client-started', path: entry.pathname }, [channel.port2]);
  await reply;
  channel.port1.close();
}

function addPageLinks() {
  const template = document.getElementById('client-head');
  const links = [...template.content.querySelectorAll('link')];
  const styles = links.filter(({ rel }) => rel === 'stylesheet').map((link) => new Promise((resolve, reject) => {
    link.onload = resolve;
    link.onerror = reject;
  }));
  document.head.append(template.content);
  return Promise.all(styles);
}

async function latestGraph() {
  return retryFetch('/' + graphName, response => response.json(), { cache: 'no-store' });
}

async function cacheBuild(graph) {
  const cache = await clientCache(graph.version);
  await cache.put(assetPath(graph.version, graphName), Response.json(graph));
  return buildFrom(cache, graph);
}

// Only advance on a version change. A missing file in the advertised build is a real error.
export async function downloadCurrent(missing, download) {
  for (;;) {
    const graph = await latestGraph();
    if (graph.version === missing) throw new DownloadError('Missing client file');
    try { return await download(graph); }
    catch (error) {
      if (!(error instanceof MissingBuild)) throw error;
      missing = graph.version;
    }
  }
}

// Reload alone can return the worker's old index. Activate a complete replacement first.
let recovery;
export function retryClient(missing) {
  if (!version) return location.reload();
  return recovery ??= (async () => {
    const progress = percent => describeProgress('boot.gettingReady', percent);
    progress(0);
    try {
      const build = await downloadCurrent(missing, async graph => {
        const next = await cacheBuild(graph);
        await complete(next, progress);
        return next;
      });
      await installUpdate(build);
    } catch (error) {
      recovery = undefined;
      showFailure(error);
    }
  })();
}

async function startClient() {
  refreshColor ??= preparePage();
  worker ??= registerWorker();
  const progress = (percent) => describeProgress('boot.gettingReady', percent);
  try {
    current = await openCurrent();
    if (!await isComplete(current.cache)) {
      const { first, texts } = current.graph;
      await locked(current, () => fill(current, { ...first, ...texts.en, ...texts[pickLanguage()] }, progress));
    }
  } catch (error) {
    if (error instanceof MissingBuild) return retryClient(version);
    showFailure(error);
    return;
  }
  try {
    await pin();
    await addPageLinks();
    refreshColor();
    const app = await import(entry.href);
    await app.firstScreen;
    document.getElementById('client-progress').close();
    finishClient().catch(() => {});
    checkClientUpdate();
  } catch {
    describeProgress('boot.startFailed', 0, () => retryClient());
  }
}

export function finishClient() {
  if (!current) return Promise.resolve();
  return secondary ??= complete(current).then(async () => {
    if (!await activeClient()) await activateClient(current.cache);
    await pin();
    updateUI?.downloadFailed(false);
  }).catch(async (error) => {
    secondary = undefined;
    if (error instanceof MissingBuild) {
      await retryClient(version);
      return false;
    }
    updateUI?.downloadFailed(true, () => retryClient());
    throw error;
  });
}

export function showClientUpdates(ui) { updateUI = ui; }

async function installUpdate(build) {
  await pin();
  await activateClient(build.cache);
  updateUI?.beforeReload();
  location.reload();
}

async function presentUpdate(job) {
  if (job !== update || updating) return;
  if (!updateUI.canUpdate()) {
    updateUI.ready(null);
    setTimeout(() => presentUpdate(job), 300);
    return;
  }
  if (job.forced) {
    updating = true;
    updateUI.ready(null);
    describeProgress('boot.updating', job.percent);
    try {
      await job.download;
      if (job === update) await installUpdate(job.build);
    } catch (error) {
      updating = false;
      showFailure(error);
    }
  } else if (job.ready) {
    updateUI.ready(job.open);
    setTimeout(() => presentUpdate(job), 300);
  } else if (job.failed) {
    updateUI.downloadFailed(true, () => retryClient());
  }
}

function queueUpdate(build, forced) {
  updateUI.ready(null);
  updateUI.downloadFailed(false);
  const job = update = { build, forced, ready: false, failed: false, percent: 0 };
  job.open = () => {
    if (updateUI.canUpdate()) installUpdate(build).catch(() => updateUI.downloadFailed(true, () => retryClient()));
  };
  job.download = complete(build, (percent) => {
    job.percent = percent;
    if (job === update && job.forced && updating) describeProgress('boot.updating', percent);
  }).catch(error => {
    if (error instanceof MissingBuild && job === update) {
      update = undefined;
      return retryClient(build.graph.version);
    }
    throw error;
  });
  job.download.then(() => { job.ready = true; presentUpdate(job); }, () => { job.failed = true; presentUpdate(job); });
  if (forced) presentUpdate(job);
}

export function checkClientUpdate(hint) {
  if (!current || !updateUI || hint?.build === version && hint.version <= current.graph.protocol) return;
  if (checked) {
    if (hint) checked.finally(() => checkClientUpdate(hint));
    return;
  }
  checked = (async () => {
    const graph = await latestGraph();
    if (graph.version === version || hint?.build && graph.version !== hint.build) return;
    const forced = graph.protocol > current.graph.protocol;
    if (update?.build.graph.version === graph.version && !update.failed) return;
    queueUpdate(await cacheBuild(graph), forced);
  })().catch(() => {}).finally(() => { checked = null; });
}

if (version) {
  document.getElementById('client-progress').addEventListener('cancel', (event) => event.preventDefault());
  addEventListener('pagehide', () => navigator.serviceWorker?.controller?.postMessage({ type: 'client-left', path: entry.pathname }));
  startClient();
}
