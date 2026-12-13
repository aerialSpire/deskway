// A name identifies a directory entry only within its stamped directory. An
// unstamped result can never prove continuity across two listings.
export function entryReference(dir, row) {
  return dir && { dir, entry: row.entry.name, stamp: row.stamp };
}

export function entryId({ dir, entry, stamp }) {
  return dir?.stamp && stamp ? JSON.stringify([dir.path, dir.stamp, entry, stamp]) : Symbol();
}

export class FileSelection {
  shown = new Map();
  selected = new Set();

  add(row, box) {
    const id = entryId(row.ref);
    this.shown.set(id, { row, box });
    box.entryId = id;
  }

  get ids() { return [...this.shown.keys()]; }
  get rows() { return [...this.selected].map(id => this.shown.get(id).row); }

  snapshot() { return { selected: [...this.selected], anchor: this.anchor }; }

  replace(ids, anchor) {
    this.anchor = this.shown.has(anchor) ? anchor : undefined;
    this.selected = new Set(ids.filter(id => this.shown.has(id)));
    for (const [id, { box }] of this.shown) {
      box.checked = this.selected.has(id);
      box.closest('.files-row').classList.toggle('selected', box.checked);
    }
  }

  toggle(id, range) {
    if (!this.shown.has(id)) return;
    if (range && this.anchor) {
      const ids = this.ids, a = ids.indexOf(this.anchor), b = ids.indexOf(id);
      this.replace(ids.slice(Math.min(a, b), Math.max(a, b) + 1), this.anchor);
    } else {
      if (!this.selected.delete(id)) this.selected.add(id);
      this.replace([...this.selected], id);
    }
  }
}
