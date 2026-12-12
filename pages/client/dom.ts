export function $(selector: string): HTMLElement;
export function $<T extends Element>(selector: string, type: new () => T): T;
export function $(selector: string, type: new () => Element = HTMLElement) {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw Error('Missing page element: ' + selector);
  return node;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
