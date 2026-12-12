// Modifier keys by the state they set.
export const MODIFIERS = Object.freeze({
  shift: ['ShiftLeft', 'ShiftRight'],
  ctrl: ['ControlLeft', 'ControlRight'],
  alt: ['AltLeft', 'AltRight'],
  meta: ['MetaLeft', 'MetaRight'],
});
const MODIFIER_CODES = new Set(Object.values(MODIFIERS).flat());
export const isModifier = (code) => MODIFIER_CODES.has(code);

export const modifierOn = (e, name) => !!e?.getModifierState?.(name);

export const eventModifiers = (e) => ({
  shift: modifierOn(e, 'Shift'), ctrl: modifierOn(e, 'Control'),
  alt: modifierOn(e, 'Alt'), meta: modifierOn(e, 'Meta'),
});

// Modifiers held through these codes (keys down here, on any keyboard of this page).
export function modsOfCodes(codes) {
  const held = new Set(codes);
  return Object.fromEntries(Object.entries(MODIFIERS).map(([k, list]) => [k, list.some((c) => held.has(c))]));
}
