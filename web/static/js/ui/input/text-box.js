// Text from this device's input methods, typed on the computer: the one way text gets there.
// Every text box that takes it is bound here: the on-screen keyboard's (“Input method”, the phone
// keyboard) and the screen's own (keyboard.js: this device's input method and dictation). What
// an input method composes goes when the word is chosen; text put in at once goes as it is;
// line breaks and deleting go as Enter, Backspace and Delete. Modifiers tapped on the on-screen
// keyboard apply: a single character with them on is a combination (Ctrl+C), and so is the
// first letter of a word started with them on.
//
import { buzz } from '../../core/env.js';
import { t } from '../../core/i18n.js';
import { Control } from '../../core/proto.js';
import { charMessage } from '../../session/input-messages.js';

// A little invisible text lets Backspace register even when nothing was typed.
const SENTINEL = '​​';

export function resetBox(box) {
  box.value = SENTINEL;
  box.setSelectionRange(SENTINEL.length, SENTINEL.length);
}

// One key with the on-screen keyboard's modifiers (and `extra`) held around it. Modifiers tapped
// once are then released.
function typeKey({ sink, mods: latchedMods, usedMods }, code, extra, event) {
  const send = (c, d) => sink.send({ t: Control.KEY, c, d });
  const latched = [...latchedMods.keys()];
  const mods = [...new Set([...latched, ...extra])];
  for (const m of mods) send(m, true);
  sink.send({ t: Control.KEY, c: code, d: true }, event, latched);
  send(code, false);
  for (const m of [...mods].reverse()) send(m, false);
  usedMods();
  buzz(5);
}

// Card actions use the computer's paste shortcut, independent of on-screen latches.
export function pasteKey({ sink, mac }) {
  const mod = mac ? 'MetaLeft' : 'ControlLeft';
  for (const [c, d] of [[mod, true], ['KeyV', true], ['KeyV', false], [mod, false]]) {
    sink.send({ t: Control.KEY, c, d });
  }
}

const encoder = new TextEncoder();

function sendText({ sink, note }, text) {
  const send = (v) => sink.send({ t: Control.TEXT, v });
  const limit = sink.maxMessageSize;
  const size = (v) => encoder.encode(JSON.stringify({ t: Control.TEXT, v })).length;
  try {
    if (!limit || size(text) <= limit) return send(text);
    const budget = limit - size('');
    let chunk = '', bytes = 0;
    // Keep each code point and CRLF pair together when splitting the draft.
    for (const [part] of text.matchAll(/\r\n|[\s\S]/gu)) {
      const length = encoder.encode(JSON.stringify(part)).length - 2;
      if (length > budget) return false;
      if (bytes + length > budget) {
        if (!send(chunk)) return false;
        chunk = '';
        bytes = 0;
      }
      chunk += part;
      bytes += length;
    }
    if (chunk && send(chunk)) return true;
  } catch (error) {
    if (!(error instanceof DOMException || error instanceof TypeError)) throw error;
  }
  note(t('kb.textSendFailed'));
  return false;
}

// Text, typed there as text. Line breaks become Enter. A single character with modifiers on is
// a combination (Ctrl+C): the computer finds its key with its own layout.
function typeText(input, text, { literal = false } = {}) {
  const { mods, sink, usedMods } = input;
  if (literal) return !!text && sendText(input, text);
  if (mods.size && [...text].length === 1 && sink.acceptsModifiedText) {
    sink.send(charMessage(text, [...mods.keys()]));
    usedMods();
    buzz(5);
    return;
  }
  const parts = text.replace(/\r\n?/g, '\n').split('\n');
  parts.forEach((p, i) => {
    if (i > 0) typeKey(input, 'Enter', []);
    if (p) sendText(input, p);
  });
}

// `endWord()` ends a word whose first letter turned out to be a combination's key.
function bindTextBox(box, input, { endWord = () => box.blur() } = {}) {
  let composing = false;
  let comboTaken = false;
  box.addEventListener('focus', () => resetBox(box));
  box.addEventListener('compositionstart', () => { composing = true; });
  // A modifier is down and the input method starts a word: its first letter is the key of the
  // combination (Ctrl+Shift+C), not the start of a word.
  box.addEventListener('compositionupdate', (e) => {
    if (!input.mods.size || !e.data || comboTaken) return;
    const ch = e.data[0];
    if (!/[a-z0-9]/i.test(ch)) return;
    const key = input.sink.compositionKey(ch, input.mods);
    if (!key) return;
    comboTaken = true;
    typeText(input, key);
    endWord();
  });
  box.addEventListener('compositionend', (e) => {
    composing = false;
    if (e.data && !comboTaken) typeText(input, e.data);
    comboTaken = false;
    resetBox(box);
  });
  box.addEventListener('input', (e) => {
    if (composing || e.isComposing) return;
    const typed = box.value.replaceAll('​', '');
    switch (e.inputType) {
      case 'insertLineBreak':
      case 'insertParagraph':
        typeKey(input, 'Enter', []);
        break;
      case 'deleteContentBackward':
        typeKey(input, 'Backspace', []);
        break;
      case 'deleteContentForward':
        typeKey(input, 'Delete', []);
        break;
      default:
        if (typed) typeText(input, typed);
    }
    resetBox(box);
  });
  box.addEventListener('blur', () => { box.value = ''; });
}

export function textInput({ sink, mods, usedMods, note }) {
  const input = { get sink() { return sink(); }, mods, usedMods, note };
  return {
    bind: (box, options) => bindTextBox(box, input, options),
    typeKey: (code, extra = [], event) => typeKey(input, code, extra, event),
    typeText: (text, options) => typeText(input, text, options),
  };
}
