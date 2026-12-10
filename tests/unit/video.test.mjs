import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.document = { getElementById: () => null };
globalThis.matchMedia = () => ({ matches: false });

const { Video } = await import('../../web/static/js/views/session/video.js');

test('a hidden desktop keeps its fitted scale and zoom when shown again', () => {
  let box = { left: 0, top: 0, width: 800, height: 450 };
  const video = Object.assign(Object.create(Video.prototype), {
    s: { desktopStage: { getBoundingClientRect: () => box }, pointer: { draw() {} } },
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
});
