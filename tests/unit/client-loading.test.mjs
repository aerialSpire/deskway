import assert from 'node:assert/strict';
import { test } from 'node:test';
import { downloadCurrent, retryFetch } from '../../web/static/js/client.js';

for (const file of ['client-build.json', 'js/main.js']) {
  test('a retired ' + file + ' advances to the current build without retrying old URLs', async t => {
    let version = 'first';
    const paths = [];
    t.mock.method(globalThis, 'fetch', async path => {
      paths.push(path);
      if (path === '/client-build.json') return Response.json({ version });
      if (version === 'first') {
        version = 'second';
        return new Response(null, { status: 404 });
      }
      return new Response(version);
    });
    const result = await downloadCurrent(undefined, graph =>
      retryFetch('/v/' + graph.version + '/' + file, response => response.text()));
    assert.equal(result, 'second');
    assert.deepEqual(paths, ['/client-build.json', '/v/first/' + file, '/client-build.json', '/v/second/' + file]);
  });
}

test('a real network failure gets three attempts and a missing current file stops recovery', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await assert.rejects(downloadCurrent(undefined, assert.fail), /offline/);
  assert.equal(request.mock.callCount(), 3);
  request.mock.mockImplementation(async () => Response.json({ version: 'unchanged' }));
  await assert.rejects(downloadCurrent('unchanged', assert.fail), /Missing client file/);
});
