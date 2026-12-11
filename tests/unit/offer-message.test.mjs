import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offerMessage, workspaceActions } from '../../web/static/js/views/offer-message.js';

const t = (key) => key;
const time = () => '12:00';
const syncing = { action: 'retry', title: 'session.notConnected', text: 'session.syncPending' };
const auth = { title: 'session.authTitle', text: 'session.signInAgain' };
const busy = { action: 'takeover', title: 'force.account', go: 'force.accountGo' };
const taken = { action: 'takeBack', title: 'session.takenTitle' };
const unavailable = { title: 'terminal.unavailable' };
const permissions = { title: 'session.permissionsTitle', text: 'session.permissionsText' };
const failed = { action: 'reconnect', title: 'session.failedTitle' };
const offline = { action: 'reconnect', title: 'session.offlineTitle' };
const ended = { title: 'session.endedTitle' };
const restarted = { action: 'reconnect', title: 'session.restartedTitle' };

const takeover = { ...busy, text: 'force.accountText' };
const takenData = { ...taken, text: 'session.dataTakenText' };

for (const [reason, details, desktop, terminal, files = terminal, context = {}] of [
  ['sync_pending', {}, syncing, syncing],
  ['auth', {}, auth, auth],
  ['busy', { controller: { name: 'Phone' } }, takeover, takeover],
  ['taken', { by: 'Phone' }, { ...taken, text: 'session.takenText' }, takenData],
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
  ['remote_off', {}, { ...ended, text: 'session.remoteOff' }, { ...ended, text: 'session.remoteOff' }],
  ['old', {}, { title: 'update.computerTitle', text: 'update.computerText' }, { title: 'update.computerTitle', text: 'update.computerText' }],
  ['full', {}, { title: 'session.cantConnect', text: 'workspace.full' }, { title: 'session.cantConnect', text: 'workspace.full' }],
]) {
  for (const [view, expected] of [['desktop', desktop], ['terminal', terminal], ['files', files]]) {
    test(`${view} shows the message and action for ${reason}${details.via ? ' via ' + details.via : ''}`, () => {
      assert.deepEqual(offerMessage({ reason, ...details }, { view, headless: view !== 'desktop', ...context, t, time }), expected);
    });
  }
}

test('the detail page disables unavailable actions and keeps the lock notice in place', () => {
  for (const [online, workspace_access, notice, available, disabled] of [
    [true, undefined, undefined, true, false],
    [true, 'locked', 'detail.workspaceLocked', true, false],
    [true, 'no_user_session', 'detail.workspaceNoUser', false, true],
    [true, 'view_only', 'audit.code.view_only', false, true],
    [false, 'locked', undefined, false, false],
  ]) {
    assert.deepEqual(workspaceActions({ online, workspace_access }, t), { notice, available, disabled });
  }
});
