// What kind of device an entry of the account's device list is (proto Device: form, access, host, enabled), decided
// once here for every place that shows a device. Pure, for views and tests.
//
// Public surface: isComputer(d), isHandheld(d), systemKeys(d), isProxied(d), inWorkspace(d), deviceGlyph(d), controllerGlyph(name),
// screenRatio(d, display).

// Its form: a computer, or a phone, tablet, emulator or simulator.
export const isComputer = (d) => (d?.form ?? 'computer') === 'computer';

// Held in the hand or shaped like it: touch first, with keys of its system.
export const isHandheld = (d) => !!d && !isComputer(d);

// Those keys, as the KeyboardEvent codes its host maps to them. An iPhone or iPad has Home alone.
export const systemKeys = (d) => !isHandheld(d) ? [] : d.os === 'android' ? ['BrowserBack', 'BrowserHome', 'LaunchApp1'] : ['BrowserHome'];

// Reached through a computer (its `host`, by ADB or WebDriverAgent) rather than running Deskway itself, as a computer
// or a phone with the Deskway app does.
export const isProxied = (d) => (d?.access ?? 'native') !== 'native';

// A device the account uses: every device running Deskway, and the proxied devices the account turned on. A proxied
// device its computer only found is listed in My devices alone, to be turned on.
export const inWorkspace = (d) => !isProxied(d) || d.enabled === true;

// The name of the glyph in ICONS that stands for the device: a computer's system, or the form of the others.
const FORM_GLYPHS = { phone: 'phone', tablet: 'tablet', emulator: 'virtualDevice', simulator: 'virtualDevice' };
export const deviceGlyph = (d) => isComputer(d) ? d.os : FORM_GLYPHS[d.form];

// A browser or AI client the account controls from has no form: the name a login starts with names its type
// (docs/i18n.md: default device names can include a device type).
export const controllerGlyph = (name) => /iPhone|iPad|Android/.test(name || '') ? 'phone' : 'laptop';

// A proxied device's screen keeps its own shape wherever its picture stands (a phone is upright): "w / h" of the
// display (its primary one by default), or null for a computer, whose picture fills its place.
const primary = (d) => Array.isArray(d.displays) ? d.displays.find((x) => x.primary) ?? d.displays[0] : undefined;
export function screenRatio(d, display = primary(d)) {
  return isHandheld(d) && display?.w > 0 && display?.h > 0 ? `${display.w} / ${display.h}` : null;
}
