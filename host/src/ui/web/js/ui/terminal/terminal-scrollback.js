export const SCROLLBACK_KEY = 'deskway.scrollback';
export const DEFAULT_SCROLLBACK = 20000;
export const SCROLLBACK_VALUES = Object.freeze([1000, 5000, 10000, DEFAULT_SCROLLBACK, 50000]);

export function scrollback(value) {
  const lines = typeof value === 'string' ? Number(value) : value;
  return SCROLLBACK_VALUES.includes(lines) ? lines : DEFAULT_SCROLLBACK;
}
