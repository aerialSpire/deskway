// A program in a terminal copies with OSC 52, a write request with a base64 UTF-8 value. Reads are ignored.
export function terminalClipboardText(data) {
  const match = /^(?:c)?;([A-Za-z0-9+/]*={0,2})$/.exec(data);
  if (!match || match[1].length > 64 * 1024) return null;
  try {
    const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { return null; }
}

// `live` is false while earlier output is drawn again: what was copied then must not be copied again.
export function onProgramCopy(term, live, copy) {
  term.parser.registerOscHandler(52, (data) => {
    const text = live() ? terminalClipboardText(data) : null;
    if (text) copy(text);
    return true;
  });
}
