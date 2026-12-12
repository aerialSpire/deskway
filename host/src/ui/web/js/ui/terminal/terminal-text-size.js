export const MIN_TEXT_SIZE = 8;
export const MAX_TEXT_SIZE = 32;
export const DEFAULT_TEXT_SIZE = 12;
export const textSize = (value) => Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, Math.round(value)));
