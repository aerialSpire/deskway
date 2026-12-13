const MAX_ITEMS = 10_000;
const MAX_DEPTH = 64;

export function pickedTree(files) {
  if (files.length > MAX_ITEMS) throw new Error('limit');
  return Array.from(files, (file) => {
    const parts = file.webkitRelativePath.split('/');
    parts.pop();
    if (parts.length > MAX_DEPTH) throw new Error('limit');
    return { file, parts };
  });
}

// What a drop carries, read while its event lasts: the folders and files as entries, and the files alone.
export function dropped(transfer) {
  const roots = [...transfer.items].filter((item) => item.kind === 'file').map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  return { roots, files: [...transfer.files] };
}

export const carriesFiles = (event) => !!event.dataTransfer && [...event.dataTransfer.types].includes('Files');

export async function droppedTree(roots, files) {
  if (!roots.length) return Array.from(files, (file) => ({ file, parts: [] }));
  const entries = [];
  async function visit(entry, parents) {
    if (entries.length >= MAX_ITEMS || parents.length >= MAX_DEPTH) throw new Error('limit');
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      entries.push({ file, parts: parents });
    } else if (entry.isDirectory) {
      const parts = [...parents, entry.name];
      entries.push({ parts });
      const reader = entry.createReader();
      for (;;) {
        const children = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!children.length) break;
        for (const child of children) await visit(child, parts);
      }
    }
  }
  for (const entry of roots) await visit(entry, []);
  return entries;
}

// Upload and relay both target the same lease-scoped directory tree on the receiving host.
export function folderTargets(manager, root) {
  const folders = new Map();
  return async (parts) => {
    if (!parts.length) return root;
    const key = JSON.stringify(parts);
    if (folders.has(key)) return folders.get(key);
    const { dir } = await manager.request('ensure_dir', { dir: root, parts }, 'directory');
    folders.set(key, dir);
    return dir;
  };
}
