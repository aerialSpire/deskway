import { approvalTranscript, checkMAC, computerKey, keyMAC, macUpdate, updateID } from './host-key.js';
import { api } from './net.js';
import { currentRoots } from './controller-login.js';

async function signedUpdate(roots, host, fields) {
  const key = await computerKey(roots.hostRoot, roots.account, host);
  return macUpdate(key, roots.account, host, { id: updateID(), epoch: roots.epoch, ...fields });
}

function grantFields(record, kind) {
  return { kind, ai_id: record.ai_id, grant: record.id, ...(kind === 'ai-grant' && { key: record.key }) };
}

async function changesFor(roots, record, kind) {
  const response = await api('GET', '/api/password');
  if (!response.ok) throw new Error('computer list unavailable');
  const { epoch, computers } = await response.json();
  if (epoch !== roots.epoch) throw new Error('password changed');
  const fields = grantFields(record, kind);
  const updates = Object.fromEntries(await Promise.all(computers.filter((host) => host.status === 'ready').map(async ({ id }) =>
    [id, await signedUpdate(roots, id, fields)])));
  return { epoch, updates };
}

async function verified(roots, record) {
  return record?.epoch === roots.epoch && checkMAC(roots.aiRoot, approvalTranscript(roots.account, record), record.mac);
}

export async function grantAI(device, previous) {
  const roots = await currentRoots();
  if (!roots) throw new Error('missing login keys');
  const approval = previous ?? { id: updateID(), ai_id: device.cred, key: device.key, epoch: roots.epoch };
  if (previous) {
    if (!await verified(roots, approval)) throw new Error('invalid approval');
  } else {
    approval.mac = await keyMAC(roots.aiRoot, approvalTranscript(roots.account, approval));
  }
  return { approval, ...await changesFor(roots, approval, 'ai-grant') };
}

export async function withdrawAI(record) {
  const roots = await currentRoots();
  if (!roots || !await verified(roots, record)) throw new Error('invalid approval');
  return changesFor(roots, record, 'ai-removal');
}

export class AiSignInRequired extends Error {}

// What signing a device's next switch needs: its host's key by the account's roots, the switch's counter, and the AI
// grants that host still lacks.
async function switchPlan(device) {
  const roots = await currentRoots();
  if (!roots) throw new Error('missing login keys');
  const response = await api('GET', switchEndpoint(device));
  if (response.status === 409) throw new AiSignInRequired();
  if (!response.ok) throw new Error('switch plan unavailable');
  const plan = await response.json();
  if (plan.epoch !== roots.epoch) throw new Error('password changed');
  return { roots, ...plan };
}
const switchEndpoint = (device) => `/api/devices/${encodeURIComponent(device.id)}/switch`;

// One device's switch (docs/devices.md, Access), signed for the host that enforces it: a proxied device's with its
// host's key. level is view, basic or full while AI is allowed.
const signedSwitch = ({ roots, counter, resume }, device, { allow, level, browser, admin }) => signedUpdate(roots, device.host, {
  kind: 'device-switch', counter: counter + 1, device: device.id, allow, ...(allow && { level }), browser, admin: allow && admin,
  ...(allow && resume && { resume }),
});

// setSwitch sets it, with the AI grants the host lacks when AI is allowed.
export async function setSwitch(device, access) {
  const plan = await switchPlan(device);
  const grants = [];
  if (access.allow) {
    for (const record of plan.missing) {
      if (await verified(plan.roots, record)) grants.push(await signedUpdate(plan.roots, device.host, grantFields(record, 'ai-grant')));
    }
  }
  const update = await signedSwitch(plan, device, access);
  if (!(await api('POST', switchEndpoint(device), { switch: update, grants })).ok) throw new Error('switch failed');
}

// turnOff takes a proxied device out of the account's use, with the switch that lets nobody in: its host must not
// go by the last one.
export async function turnOff(device) {
  const update = await signedSwitch(await switchPlan(device), device, { allow: false, browser: false, admin: false });
  if (!(await api('DELETE', `/api/devices/${encodeURIComponent(device.id)}`, { switch: update })).ok) throw new Error('turning off failed');
}
