export class Element extends EventTarget {
  classList = { add() {}, remove() {}, toggle() {} };
  style = {};
  childNodes = [];
  attributes = new Map();

  constructor(tagName) {
    super();
    this.tagName = tagName;
  }

  get firstElementChild() { return this.childNodes.find((node) => node instanceof Element); }
  get children() { return this.childNodes.filter((node) => node instanceof Element); }
  get nextElementSibling() {
    const children = this.parentElement?.children;
    return children?.[children.indexOf(this) + 1] ?? null;
  }
  get textContent() { return this.childNodes.map((node) => node.textContent ?? node).join(''); }
  set textContent(value) { this.replaceChildren(...(value ? [String(value)] : [])); }
  insertBefore(node, before) {
    if (before === node) return;
    node.remove();
    node.parentElement = this;
    const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(index, 0, node);
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof Element) {
        node.remove();
        node.parentElement = this;
      }
      this.childNodes.push(node);
    }
  }
  prepend(...nodes) { for (const node of nodes.reverse()) this.insertBefore(node, this.childNodes[0] ?? null); }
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
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  toggleAttribute(name, on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }
  // Only attribute selectors, [name] or [name="value"]: what the code under test asks of a page root.
  querySelector(selector) {
    const [, name, value] = selector.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/) ?? [];
    if (!name) throw new Error(`fake querySelector: ${selector}`);
    for (const child of this.children) {
      const own = child.getAttribute(name);
      if (own !== null && (value === undefined || own === value)) return child;
      const deeper = child.querySelector(selector);
      if (deeper) return deeper;
    }
    return null;
  }
  setSelectionRange() {}
  focus() {}
  blur() {}
}

export function dispatch(target, type, fields) {
  target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
}

export function createElement(tag) {
  const element = new Element(tag);
  element.dataset = {};
  if (tag === 'template') element.content = { firstChild: new Element('svg') };
  return element;
}
