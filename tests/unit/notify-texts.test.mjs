import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationOf } from '../../web/static/js/core/notify-texts.js';

// What a notification says, from the page and the service worker alike.
test('a notification names the computer, the terminal and its state, one per terminal', () => {
  const texts = {
    computers: { pc1: { name: 'MacBook Pro', terminals: { 7: 'Release review' } } },
    states: { waiting: '待处理', done: '已完成', failed: '执行失败' },
  };
  const message = { device: 'pc1', terminal: 7, number: 2, state: 'waiting', count: 3 };
  assert.deepEqual(notificationOf(message, texts), { title: 'MacBook Pro', options: {
    body: 'Release review #2 · 待处理', tag: 'pc1:7', renotify: true, icon: '/icons/icon-192.png', data: { device: 'pc1', terminal: 7 },
  } });
  // Without names (the page never saw them), the number and the state word still say which one.
  const bare = notificationOf({ ...message, terminal: 9, number: 4, state: 'failed' }, texts);
  assert.equal(bare.title, 'MacBook Pro');
  assert.equal(bare.options.body, '#4 · 执行失败');
  assert.equal(notificationOf({ ...message, device: 'gone' }).title, 'Deskway');
});
