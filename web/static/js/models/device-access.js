// Whether the account's browsers may open a device now, as the device list says (proto Device: remote_off, ai), decided
// once for every place that shows a device or a way into it. Its host enforces the same. Pure, for views and tests.
//
// Public surface: accessOff(d), ACCESS_OFF.

// The two switches that keep browsers out, by the reason a connection is refused for, each with its short words:
// remote access, switched off at the host and only turned on there, and browser access, a switch on the device's page.
export const ACCESS_OFF = Object.freeze({ remote_off: 'status.remoteOff', browser_off: 'status.browserOff' });

// The reason, or undefined while browsers may open it.
export const accessOff = (d) => d?.remote_off ? 'remote_off' : d?.ai?.browser === false ? 'browser_off' : undefined;
