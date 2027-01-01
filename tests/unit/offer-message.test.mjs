import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failedMessage, offerMessage, workspaceActions } from '../../web/static/js/models/offer-message.js';

const t = (key) => key;
const syncing = { action: 'retry', title: 'session.notConnected', text: 'session.syncPending' };
const auth = { title: 'session.authTitle', text: 'session.signInAgain' };
const unavailable = { title: 'terminal.unavailable' };
const permissions = { title: 'session.permissionsTitle', text: 'session.permissionsText' };
const failed = { action: 'reconnect', title: 'session.failedTitle' };
const offline = { action: 'reconnect', title: 'session.offlineTitle' };
const ended = { title: 'session.endedTitle' };
const remoteOff = { title: 'status.remoteOff', text: 'session.remoteOff' };
const browserOff = { title: 'status.browserOff', text: 'session.browserOff' };
const restarted = { action: 'reconnect', title: 'session.restartedTitle' };


for (const [reason, details, desktop, terminal, files = terminal, context = {}] of [
  ['sync_pending', {}, syncing, syncing],
  ['auth', {}, auth, auth],
  ['failed', { established: true }, { ...failed, text: 'session.failedText' }, { ...failed, text: 'terminal.ended' }, { ...failed, text: 'files.ended' }],
  ['gone', { established: true, cause: 'host' }, { ...offline, text: 'session.offlineText' }, { ...offline, text: 'terminal.ended' }, { ...offline, text: 'files.ended' }],
  ['ended', { established: true, via: 'end' }, { ...ended, text: 'session.endedText' }, { ...ended, text: 'terminal.ended' }, { ...ended, text: 'files.ended' }],
  ['ended', { established: true, via: 'bye' }, { ...restarted, text: 'session.restartedText' }, { ...restarted, text: 'terminal.ended' }, { ...restarted, text: 'files.ended' }],
  ['no_terminal', {}, unavailable, unavailable],
  ['locked', {}, { ...ended, action: 'desktop', text: 'detail.workspaceLocked' }, { ...ended, action: 'desktop', text: 'detail.workspaceLocked' }],
  ['no_user_session', {}, { ...ended, text: 'session.noUserSession' }, { ...ended, action: 'desktop', text: 'detail.workspaceNoUser' }, undefined, { headless: false }],
  ['panel_unavailable', {}, { ...ended, text: 'session.panelUnavailable' }, { ...ended, text: 'session.panelUnavailable' }],
  ['user_changed', {}, { ...ended, text: 'detail.workspaceUserChanged' }, { ...ended, text: 'detail.workspaceUserChanged' }],
  ['view_only', {}, { title: 'audit.code.view_only' }, { title: 'audit.code.view_only' }],
  ['permissions', {}, permissions, permissions],
  ['remote_off', {}, remoteOff, remoteOff],
  ['browser_off', {}, browserOff, browserOff],
  ['full', {}, { title: 'session.cantConnect', text: 'workspace.full' }, { title: 'session.cantConnect', text: 'workspace.full' }],
]) {
  for (const [view, expected] of [['desktop', desktop], ['terminal', terminal], ['files', files]]) {
    test(`${view} shows the message and action for ${reason}${details.via ? ' via ' + details.via : ''}`, () => {
      assert.deepEqual(offerMessage({ reason, ...details }, { view, headless: view !== 'desktop', ...context, t }), expected);
    });
  }
}

test('a failed link says how its connection ended, and otherwise that none was made', () => {
  const none = 'session.notConnected';
  for (const [reason, ended, title] of [
    ['failed', undefined, none],
    ['gone', { established: false, via: 'bye' }, none],
    ['failed', { established: true, cause: 'network' }, 'session.failedTitle'],
    ['failed', { established: true, cause: 'host' }, 'session.offlineTitle'],
    ['ended', { established: true, via: 'bye' }, 'session.restartedTitle'],
    ['ended', { established: true, via: 'end' }, 'session.endedTitle'],
    ['stale', { established: false, via: 'bye' }, none],
  ]) assert.equal(failedMessage({ state: 'failed', reason, ended }, { view: 'desktop', t }).title, title, reason);
});

test('the detail page disables unavailable actions and keeps the lock notice in place', () => {
  for (const [online, workspace_access, notice, available] of [
    [true, undefined, undefined, true],
    [true, 'locked', 'detail.workspaceLocked', true],
    [true, 'no_user_session', 'detail.workspaceNoUser', false],
    [true, 'view_only', 'audit.code.view_only', false],
    [false, 'locked', undefined, false],
  ]) {
    assert.deepEqual(workspaceActions({ online, workspace_access }, t), { notice, available });
  }
});
