// What a search finds in the workspace: computers, their terminals and folders visited lately.
import { terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';

export function findTargets(text, { source, folders = [] }) {
  const wanted = text.trim().toLocaleLowerCase();
  const matches = (value) => value.toLocaleLowerCase().includes(wanted);
  const named = new Set(source.computers.filter(({ name }) => matches(name)).map(({ id }) => id));
  return {
    computers: source.computers.filter(({ id }) => named.has(id)),
    terminals: source.rows.filter((row) => named.has(row.computer) || matches(terminalTitle(row)) || matches(terminalNumber(row))),
    folders: folders.filter(({ name }) => matches(name)),
  };
}
