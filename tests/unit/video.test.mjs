import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.document = { getElementById: () => null };
globalThis.matchMedia = () => ({ matches: false });

const { Video } = await import('../../web/static/js/tools/desktop/video.js');

test('a hidden desktop keeps its fitted scale and zoom when shown again', () => {
  let box = { left: 0, top: 0, width: 800, height: 450 };
  let marks;
  const video = Object.assign(Object.create(Video.prototype), {
    s: { desktopStage: { getBoundingClientRect: () => box }, pointer: { draw() {} }, marks: { place: (at) => { marks = at; } } },
    el: { videoWidth: 1600, videoHeight: 900, style: {} },
    zoom: { s: 1, x: 0, y: 0 },
  });
  video.setZoom(2, 400, 225, 0, 0);
  const fitted = { ...video.fitted };
  const zoom = { ...video.zoom };
  const transform = video.el.style.transform;

  box = { ...box, width: 0, height: 0 };
  video.refit();
  assert.deepEqual(video.fitted, fitted);
  assert.deepEqual(video.zoom, zoom);
  assert.equal(video.el.style.transform, transform);

  box = { ...box, width: 640, height: 360 };
  video.refit();
  assert.equal(video.fitted.fit, 0.4);
  assert.deepEqual(video.zoom, { s: 2, x: -320, y: -180 });
  assert.deepEqual(video.rect(), { left: -320, top: -180, w: 1280, h: 720 });
  // What is pointed out lies on the picture as it is shown.
  assert.deepEqual(marks, { left: -320, top: -180, width: 1280, height: 720 });
});

test('a stage that keeps changing size is sent to the host once it settles, refitted at every step', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { VIEW_SETTLE_MS } = await import('../../web/static/js/tools/desktop/video.js');
  let resized;
  globalThis.ResizeObserver = class { constructor(cb) { resized = cb; } observe() {} disconnect() {} };
  globalThis.window = { devicePixelRatio: 1, matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }) };
  let box = { left: 0, top: 0, width: 800, height: 450 };
  const sent = [];
  let refits = 0;
  const video = Object.assign(Object.create(Video.prototype), {
    s: { connected: true, desktopStage: { getBoundingClientRect: () => box }, send: (m) => { sent.push(m); return true; } },
    zoom: { s: 1, x: 0, y: 0 },
    note: { hidden: true },
    limit: Promise.resolve(null),
    lastView: null,
    viewTimer: null,
    resizes: null,
  });
  video.refit = () => { refits++; };
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  video.startView();
  await settle();
  assert.deepEqual(sent.map((m) => m.w), [800], 'the view is sent at once when the connection is up');

  // A window dragged wider, a size a frame.
  for (const width of [820, 860, 900, 960]) {
    box = { ...box, width };
    resized();
    t.mock.timers.tick(16);
    await settle();
  }
  assert.equal(refits, 4, 'the picture is refitted at every step');
  assert.deepEqual(sent.map((m) => m.w), [800], 'nothing reaches the host while the size keeps changing');
  t.mock.timers.tick(VIEW_SETTLE_MS);
  await settle();
  assert.deepEqual(sent.map((m) => m.w), [800, 960], 'the settled size is sent once');

  // A zoom that ends is sent at once, and a resize pending then is not sent twice.
  box = { ...box, width: 1000 };
  resized();
  video.zoomEnded();
  await settle();
  t.mock.timers.tick(VIEW_SETTLE_MS);
  await settle();
  assert.deepEqual(sent.map((m) => m.w), [800, 960, 1000]);

  // The session ends with a resize pending: nothing is sent after it.
  box = { ...box, width: 1100 };
  resized();
  video.reset();
  t.mock.timers.tick(VIEW_SETTLE_MS);
  await settle();
  assert.deepEqual(sent.map((m) => m.w), [800, 960, 1000]);
  delete globalThis.ResizeObserver;
  delete globalThis.window;
});
