// Two entries of the account that are one physical device (proto DeviceLink), such as a phone reached by USB from a
// computer and with the Deskway app on it. Each keeps its own switch and record. Pure, for views and tests.
//
// Public surface: linkedTo(d, devices), standIn(d, devices).
import { inWorkspace } from './device-kind.js';

// The other entry of the same device, when it is listed.
export const linkedTo = (d, devices) => d?.link ? devices.find(({ id }) => id === d.link.device) ?? null : null;

// What can be used in place of an entry that is offline: the other one while it is there, and whether the account
// lets it stand in by itself.
export function standIn(d, devices) {
  const other = d && !d.online ? linkedTo(d, devices) : null;
  return other?.online && inWorkspace(other) ? { device: other, auto: !!d.link.auto } : null;
}
