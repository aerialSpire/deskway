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

// setSwitch signs one device's switch (docs/devices.md, Access) for the host that enforces it,
// with the AI grants that host still lacks when AI is allowed. A proxied device's switch is
// signed with its host's key. level is view, basic or full while AI is allowed.
export async function setSwitch(device, { allow, level, browser, admin }) {
  const roots = await currentRoots();
  if (!roots) throw new Error('missing login keys');
  const endpoint = `/api/devices/${encodeURIComponent(device.id)}/switch`;
  const response = await api('GET', endpoint);
  if (response.status === 409) throw new AiSignInRequired();
  if (!response.ok) throw new Error('switch plan unavailable');
  const { epoch, counter, missing, resume } = await response.json();
  if (epoch !== roots.epoch) throw new Error('password changed');
  const grants = [];
  if (allow) {
    for (const record of missing) {
      if (await verified(roots, record)) grants.push(await signedUpdate(roots, device.host, grantFields(record, 'ai-grant')));
    }
  }
  const update = await signedUpdate(roots, device.host, {
    kind: 'device-switch', counter: counter + 1, device: device.id, allow, ...(allow && { level }), browser, admin: allow && admin,
    ...(allow && resume && { resume }),
  });
  if (!(await api('POST', endpoint, { switch: update, grants })).ok) throw new Error('switch failed');
}
