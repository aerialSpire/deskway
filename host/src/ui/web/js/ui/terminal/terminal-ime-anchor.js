const QUIET_MS = 150;

// Load after Terminal.open so the render listener runs after xterm's own IME update.
export class TerminalImeAnchor {
  activate(term) {
    const screen = term.element.querySelector('.xterm-screen');
    const textarea = screen.querySelector('.xterm-helper-textarea');
    const composition = screen.querySelector('.composition-view');
    const cursor = () => {
      const { cursorX, cursorY } = term.buffer.active;
      return { col: cursorX, row: cursorY };
    };
    let anchor = cursor();
    let quiet;
    const pin = () => {
      const width = parseFloat(screen.style.width), height = parseFloat(screen.style.height);
      if (!width || !height) return;
      const left = Math.min(anchor.col, term.cols - 1) * width / term.cols;
      const top = Math.min(anchor.row, term.rows - 1) * height / term.rows;
      for (const { style } of [textarea, composition]) {
        if (!style.left || Math.abs(parseFloat(style.left) - left) > 0.001) style.left = left + 'px';
        if (!style.top || Math.abs(parseFloat(style.top) - top) > 0.001) style.top = top + 'px';
      }
    };
    const follow = () => {
      anchor = cursor();
      pin();
    };
    const listeners = new AbortController();
    // xterm reads a finished composition from where the field ended when it began. Text an input method commits
    // outside a composition (punctuation, a bracket pair it inserts with the caret between) stays in the field, the
    // caret anywhere in it, and the next composition is read from the wrong place: "（你好）" arrived as "（）'）".
    // xterm has sent that text already, so the field is emptied once xterm's own deferred reads have run.
    let composing = false, emptying;
    textarea.addEventListener('compositionstart', () => {
      composing = true;
      clearTimeout(emptying);
      // If output is already moving the cursor, start at the last settled position.
      if (quiet === undefined) follow();
      else pin();
    }, { signal: listeners.signal });
    textarea.addEventListener('compositionend', () => { setTimeout(() => { composing = false; }); }, { signal: listeners.signal });
    textarea.addEventListener('input', () => {
      clearTimeout(emptying);
      emptying = setTimeout(() => { if (!composing) textarea.value = ''; });
    }, { signal: listeners.signal });
    textarea.addEventListener('compositionupdate', pin, { signal: listeners.signal });
    const render = term.onRender(pin);
    const parsed = term.onWriteParsed(() => {
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        quiet = undefined;
        follow();
      }, QUIET_MS);
      pin();
    });
    // xterm also updates inline styles on cursor moves and in a deferred composition
    // measurement. Restore the position before paint even if no render event follows.
    const observer = new MutationObserver(pin);
    for (const el of [textarea, composition]) observer.observe(el, { attributeFilter: ['style'] });
    pin();

    this.cleanup = () => {
      clearTimeout(quiet);
      clearTimeout(emptying);
      listeners.abort();
      render.dispose();
      parsed.dispose();
      observer.disconnect();
    };
  }

  dispose() { this.cleanup(); }
}
