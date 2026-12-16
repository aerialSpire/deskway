// Pasting several lines where the program has not asked for bracketed paste sends each line as if typed and run.
// Such a paste is asked about first; a program that brackets pastes (an editor, an AI agent) is never interrupted.
//
// Public surface: pasteRuns(term, text), pasteLines(text).
const trailing = /[\r\n]+$/;

export const pasteLines = (text) => text.replace(trailing, '').split(/\r\n|\r|\n/);
export const pasteRuns = (term, text) => !term.modes.bracketedPasteMode && pasteLines(text).length > 1;
