export class Element extends EventTarget {
  classList = { add() {}, remove() {} };
  style = {};
  childNodes = [];
  attributes = new Map();

  constructor(tagName) {
    super();
    this.tagName = tagName;
  }

  get firstElementChild() { return this.childNodes.find((node) => node instanceof Element); }
  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof Element) {
        node.remove();
        node.parentElement = this;
      }
      this.childNodes.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const node of this.childNodes) if (node instanceof Element) node.parentElement = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentElement) return;
    const children = this.parentElement.childNodes;
    children.splice(children.indexOf(this), 1);
    this.parentElement = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setSelectionRange() {}
  focus() {}
  blur() {}
}

export function dispatch(target, type, fields) {
  target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
}
