// Used only to decide whether a path action belongs in the selection menu.
export const terminalPathActions = [
  ['preview', 'files.preview'],
  ['download', 'files.download'],
  ['reveal', 'terminal.pathReveal'],
];

// A path as it is typed into a shell: quoted when it has a space.
export const typedPath = (path) => path.includes(' ') ? `"${path}"` : path;

export function terminalPath(value) {
  const path = value.trim().replace(/^["'\x60([{<]+|["'\x60)\]}>.,;:!?]+$/g, '');
  if (!path || path.length > 2048 || Array.from(path).length > 1024
      || /[\u0000-\u001f\u007f-\u009f]/u.test(path) || /^[a-z][a-z\d+.-]*:\/\//i.test(path)) return null;
  return /[/\\]/.test(path) ? path : null;
}
