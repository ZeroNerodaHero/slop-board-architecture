import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('.') || !context.parentURL?.includes('/frontend/src/')) return next(specifier, context);
    const base = new URL(specifier, context.parentURL).href;
    return next([`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

type Heard = { type: string; run: (e: object) => void; capture: boolean };
type Kid = FakeNode | string;
type Point = [FakeNode, number];
export type Spot = [line: number, letters: number];

const SIGNS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\u00a0': '&nbsp;', '"': '&quot;' };
const escaped = (text: string, signs: RegExp) => text.replace(signs, (c) => SIGNS[c]!);
const plain = (text: string) => text.replace(/&(?:amp|lt|gt|nbsp|quot);/g, (sign) => Object.keys(SIGNS).find((c) => SIGNS[c] === sign)!);

class FakeNode {
  static TEXT_NODE = 3;
  static ELEMENT_NODE = 1;
  static DOCUMENT_POSITION_FOLLOWING = 4;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  nodeType: number;
  nodeName: string;
  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
  }
  get ownerDocument() {
    return page;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode instanceof FakeElement ? this.parentNode : null;
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): FakeNode | null {
    return this.parentNode?.childNodes[this.spot + 1] ?? null;
  }
  get spot(): number {
    return this.parentNode?.childNodes.indexOf(this) ?? -1;
  }
  get size(): number {
    return this.childNodes.length;
  }
  get isConnected() {
    return page.body.contains(this);
  }
  get textContent(): string {
    return this.childNodes.map((kid) => (kid.nodeType === 8 ? '' : kid.textContent)).join('');
  }
  set textContent(text: string) {
    this.replaceChildren(...(text ? [text] : []));
  }
  get all(): FakeNode[] {
    return this.childNodes.flatMap((kid) => [kid, ...kid.all]);
  }
  get html(): string {
    return this.childNodes.map((kid) => kid.html).join('');
  }
  contains(node: FakeNode | null): boolean {
    for (let at = node; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  insertBefore(node: FakeNode, next: FakeNode | null) {
    for (const kid of node.nodeType === 11 ? [...node.childNodes] : [node]) {
      kid.remove();
      this.childNodes.splice(next ? next.spot : this.size, 0, kid);
      kid.parentNode = this;
    }
    return node;
  }
  appendChild(node: FakeNode) {
    return this.insertBefore(node, null);
  }
  append(...kids: Kid[]) {
    for (const kid of kids) this.appendChild(typeof kid === 'string' ? new FakeText(kid) : kid);
  }
  replaceChildren(...kids: Kid[]) {
    for (const kid of this.childNodes.slice()) kid.remove();
    this.append(...kids);
  }
  removeChild(node: FakeNode) {
    node.remove();
    return node;
  }
  remove() {
    this.parentNode?.childNodes.splice(this.spot, 1);
    this.parentNode = null;
  }
  after(...kids: Kid[]) {
    const box = this.parentNode!;
    const next = this.nextSibling;
    for (const kid of kids) box.insertBefore(typeof kid === 'string' ? new FakeText(kid) : kid, next);
  }
  before(node: FakeNode) {
    this.parentNode!.insertBefore(node, this);
  }
  replaceWith(...kids: Kid[]) {
    this.after(...kids);
    this.remove();
  }
  copy(): FakeNode {
    return new FakeNode(this.nodeType, this.nodeName);
  }
  cloneNode(deep = false): FakeNode {
    const twin = this.copy();
    if (deep) twin.append(...this.childNodes.map((kid) => kid.cloneNode(true)));
    return twin;
  }
  compareDocumentPosition(other: FakeNode) {
    return compare([this, 0], [other, 0]) < 0 ? 4 : 2;
  }
}

class FakeText extends FakeNode {
  data: string;
  constructor(data: string) {
    super(3, '#text');
    this.data = data;
  }
  get length() {
    return this.data.length;
  }
  override get size() {
    return this.data.length;
  }
  override get textContent() {
    return this.data;
  }
  override set textContent(text: string) {
    this.data = text;
  }
  override get html() {
    return escaped(this.data, /[&<>\u00a0]/g);
  }
  override copy() {
    return new FakeText(this.data);
  }
  replaceData(at: number, count: number, data: string) {
    this.data = this.data.slice(0, at) + data + this.data.slice(at + count);
    for (const end of ['from', 'to'] as const) {
      const [node, offset] = selection.range?.[end] ?? [];
      if (node === this && offset! > at && offset! <= at + count) selection.range![end] = [node, at];
    }
  }
  splitText(at: number) {
    const tail = new FakeText(this.data.slice(at));
    this.data = this.data.slice(0, at);
    this.after(tail);
    return tail;
  }
}

class FakeComment extends FakeText {
  constructor(data: string) {
    super(data);
    this.nodeType = 8;
    this.nodeName = '#comment';
  }
  override get html() {
    return `<!--${this.data}-->`;
  }
  override copy() {
    return new FakeComment(this.data);
  }
}

const FONT_SIZE = /(?:^|;)\s*font-size\s*:\s*([^;]*[^;\s]);?/;

const styleOf = ({ names }: FakeElement) => ({
  get fontSize() {
    return (engine.styles && FONT_SIZE.exec(names.get('style') ?? '')?.[1]) || '';
  },
  set fontSize(size: string) {
    names.set('style', `font-size: ${size};`);
  },
  setProperty: () => undefined,
  removeProperty: (name: string) => {
    if (name === 'font-size' && names.has('style')) names.set('style', names.get('style')!.replace(FONT_SIZE, '').trim());
  }
});

class FakeElement extends FakeNode {
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  names = new Map<string, string>();
  heard: Heard[] = [];
  style = styleOf(this);
  dataset = new Proxy({} as Record<string, string>, {
    get: (_, name: string) => this.names.get(`data-${name}`),
    set: (_, name: string, value: string) => Boolean(this.names.set(`data-${name}`, value))
  });
  constructor(name: string) {
    super(1, name.toUpperCase());
  }
  get tagName() {
    return this.nodeName;
  }
  get children() {
    return this.childNodes.filter((kid) => kid instanceof FakeElement);
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get previousElementSibling(): FakeElement | null {
    return this.parentNode?.childNodes.slice(0, this.spot).findLast((kid) => kid instanceof FakeElement) ?? null;
  }
  get nextElementSibling(): FakeElement | null {
    return this.parentNode?.childNodes.slice(this.spot + 1).find((kid) => kid instanceof FakeElement) ?? null;
  }
  get innerHTML() {
    return super.html;
  }
  set innerHTML(html: string) {
    this.replaceChildren(...parsed(html).childNodes);
  }
  override get html(): string {
    const name = this.nodeName.toLowerCase();
    const open = `<${name}${[...this.names].map(([key, value]) => ` ${key}="${escaped(value, /[&"\u00a0]/g)}"`).join('')}>`;
    return name === 'br' || name === 'wbr' ? open : `${open}${super.html}</${name}>`;
  }
  override copy() {
    const twin = new FakeElement(this.nodeName);
    for (const [key, value] of this.names) twin.names.set(key, value);
    return twin;
  }
  getAttribute(name: string) {
    return this.names.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.names.set(name, String(value));
  }
  removeAttribute(name: string) {
    this.names.delete(name);
  }
  hasAttribute(name: string) {
    return this.getAttribute(name) !== null;
  }
  hasAttributes() {
    return this.names.size > 0;
  }
  matches(what: string): boolean {
    return what.split(',').some((one) => {
      const [, name = '', key, how, part = ''] = /^\*?([a-z0-9]*)(?:\[([a-z-]+)(?:([*^])="([^"]+)")?\])?$/.exec(one.trim()) ?? assertKnown(one);
      return (!name || name.toUpperCase() === this.nodeName) && (!key || (this.names.has(key) && String(this.names.get(key))[how === '^' ? 'startsWith' : 'includes'](part)));
    });
  }
  closest(what: string): FakeElement | null {
    return this.matches(what) ? this : (this.parentElement?.closest(what) ?? null);
  }
  under(root: FakeElement, whats: string[]): boolean {
    const above = whats.slice(0, -1);
    if (!this.matches(whats.at(-1)!)) return false;
    for (let at = this.parentElement; above.length > 0 && at && at !== root; at = at.parentElement) if (at.under(root, above)) return true;
    return above.length === 0;
  }
  querySelectorAll(what: string) {
    const [scope, ...whats] = what.split(' ');
    if (scope === ':scope') return this.all.filter((node): node is FakeElement => node instanceof FakeElement && node.under(this, whats));
    return this.all.filter((node): node is FakeElement => node instanceof FakeElement && node.matches(what));
  }
  querySelector(what: string) {
    return this.querySelectorAll(what)[0] ?? null;
  }
  focus() {}
  dispatchEvent({ type, inputType }: FakeInputEvent) {
    return fire(type, { inputType, data: null });
  }
  addEventListener(type: string, run: Heard['run'], how?: boolean | { capture?: boolean }) {
    this.heard.push({ type, run, capture: typeof how === 'object' ? Boolean(how.capture) : Boolean(how) });
  }
  removeEventListener(type: string, run: Heard['run']) {
    this.heard = this.heard.filter((one) => one.type !== type || one.run !== run);
  }
}

class FakeFragment extends FakeElement {
  constructor() {
    super('#fragment');
    this.nodeType = 11;
  }
}

function assertKnown(what: string): never {
  throw new Error(`the fake page can not look for ${what}`);
}

function parsed(html: string): FakeFragment {
  const top = new FakeFragment();
  let at: FakeNode = top;
  for (const [part, note, close, name, names = ''] of html.matchAll(/<!--(.*?)-->|<(\/?)([a-z0-9]+)([^>]*)>|[^<]+/g)) {
    if (note !== undefined) at.append(new FakeComment(note));
    else if (!name) at.append(plain(part));
    else if (close) at = at.parentNode!;
    else {
      const el = new FakeElement(name);
      for (const [, key = '', value = ''] of names.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) el.names.set(key, plain(value));
      at.append(el);
      if (name !== 'br' && name !== 'wbr') at = el;
    }
  }
  return top;
}

export function pageOf(html: string): FakeElement {
  const body = new FakeElement('body');
  body.innerHTML = html;
  return body;
}

const pathOf = (node: FakeNode): number[] => (node.parentNode ? [...pathOf(node.parentNode), node.spot] : []);

function compare(a: Point, b: Point): number {
  const one = [...pathOf(a[0]), a[1]];
  const two = [...pathOf(b[0]), b[1]];
  for (let i = 0; i < Math.min(one.length, two.length); i++) if (one[i] !== two[i]) return one[i]! - two[i]!;
  return one.length - two.length;
}

export const drawn: { linesOf: (words: string) => number } = { linesOf: () => 1 };

class FakeRange {
  from: Point = [page.body, 0];
  to: Point = [page.body, 0];
  getBoundingClientRect() {
    const { style } = this.from[0].parentElement!;
    return { width: this.toString().length * 60 - (style.fontVariantLigatures === 'normal' && /tt|ff/.test(this.toString()) ? 9 : 0) };
  }
  getClientRects() {
    return Array.from({ length: drawn.linesOf(this.toString()) }, (_, i) => ({ width: 9, height: 20, top: i * 20 }));
  }
  get startContainer() {
    return this.from[0];
  }
  get startOffset() {
    return this.from[1];
  }
  get endContainer() {
    return this.to[0];
  }
  get endOffset() {
    return this.to[1];
  }
  get collapsed() {
    return this.from[0] === this.to[0] && this.from[1] === this.to[1];
  }
  get commonAncestorContainer() {
    let box = this.from[0];
    while (!box.contains(this.to[0])) box = box.parentNode!;
    return box;
  }
  setStart(node: FakeNode, offset: number) {
    const moved = !topOf(node).contains(this.to[0]) || compare([node, offset], this.to) > 0;
    this.from = [node, offset];
    if (moved) this.to = this.from;
  }
  setEnd(node: FakeNode, offset: number) {
    const moved = !topOf(node).contains(this.from[0]) || compare([node, offset], this.from) < 0;
    this.to = [node, offset];
    if (moved) this.from = this.to;
  }
  selectNode(node: FakeNode) {
    this.setStart(node.parentNode!, node.spot);
    this.setEnd(node.parentNode!, node.spot + 1);
  }

  setStartAfter(node: FakeNode) {
    this.setStart(node.parentNode!, node.spot + 1);
  }
  setEndBefore(node: FakeNode) {
    this.setEnd(node.parentNode!, node.spot);
  }
  selectNodeContents(node: FakeNode) {
    this.from = [node, 0];
    this.to = [node, node.size];
  }
  collapse(start = false) {
    if (start) this.to = this.from;
    else this.from = this.to;
  }
  cloneRange() {
    const twin = new FakeRange();
    twin.from = this.from;
    twin.to = this.to;
    return twin;
  }
  comparePoint(node: FakeNode, offset: number) {
    return compare([node, offset], this.from) < 0 ? -1 : compare([node, offset], this.to) > 0 ? 1 : 0;
  }
  intersectsNode(node: FakeNode) {
    return compare([node.parentNode!, node.spot], this.to) < 0 && compare([node.parentNode!, node.spot + 1], this.from) > 0;
  }
  part(node: FakeNode): FakeNode | null {
    if (!this.intersectsNode(node)) return null;
    const twin = node.cloneNode();
    if (node instanceof FakeText) (twin as FakeText).data = node.data.slice(node === this.from[0] ? this.from[1] : 0, node === this.to[0] ? this.to[1] : node.length);
    else twin.append(...node.childNodes.flatMap((kid) => this.part(kid) ?? []));
    return twin;
  }
  cloneContents() {
    const out = new FakeFragment();
    const box = this.commonAncestorContainer;
    out.append(...(box instanceof FakeText ? [box] : box.childNodes).flatMap((kid) => this.part(kid) ?? []));
    return out;
  }
  deleteContents() {
    const box = this.commonAncestorContainer;
    const inside = (box instanceof FakeText ? [box] : box.all).filter((node) => this.intersectsNode(node));
    const [[first, start], [last, end]] = [this.from, this.to];
    const whole = inside.filter(
      (node) => node !== first && node !== last && this.comparePoint(node.parentNode!, node.spot) === 0 && this.comparePoint(node.parentNode!, node.spot + 1) === 0
    );
    if (first === last && first instanceof FakeText) first.data = first.data.slice(0, start) + first.data.slice(end);
    else {
      if (first instanceof FakeText) first.data = first.data.slice(0, start);
      if (last instanceof FakeText) last.data = last.data.slice(end);
    }
    for (const node of whole) node.remove();
    this.to = this.from;
  }
  insertNode(node: FakeNode) {
    const [box, offset] = this.from;
    if (!(box instanceof FakeText)) box.insertBefore(node, box.childNodes[offset] ?? null);
    else box.parentNode!.insertBefore(node, offset < box.length ? box.splitText(offset) : box.nextSibling);
  }
  toString() {
    return this.cloneContents().textContent;
  }
}

const topOf = (node: FakeNode): FakeNode => (node.parentNode ? topOf(node.parentNode) : node);

const selection = {
  range: null as FakeRange | null,
  get rangeCount() {
    return this.range ? 1 : 0;
  },
  get isCollapsed() {
    return this.range?.collapsed ?? true;
  },
  get anchorNode() {
    return this.range?.startContainer ?? null;
  },
  get anchorOffset() {
    return this.range?.startOffset ?? 0;
  },
  get focusNode() {
    return this.range?.endContainer ?? null;
  },
  get focusOffset() {
    return this.range?.endOffset ?? 0;
  },
  getRangeAt() {
    return this.range!;
  },
  removeAllRanges() {
    this.range = null;
  },
  addRange(range: FakeRange) {
    this.range = range;
  },
  selectAllChildren(node: FakeNode) {
    this.setBaseAndExtent(node, 0, node, node.size);
  },
  collapseToStart() {
    this.range!.collapse(true);
  },
  collapseToEnd() {
    this.range!.collapse();
  },
  collapse(node: FakeNode, offset: number) {
    this.setBaseAndExtent(node, offset, node, offset);
  },
  setBaseAndExtent(...[from, start, to, end]: [FakeNode, number, FakeNode, number]) {
    this.range = new FakeRange();
    this.range.from = [from, start];
    this.range.to = [to, end];
  }
};

const page = Object.assign(new FakeElement('#document'), {
  nodeType: 9,
  activeElement: null,
  fonts: [],
  documentElement: new FakeElement('html'),
  body: new FakeElement('body'),
  createElement: (name: string) => new FakeElement(name),
  createTextNode: (text: string) => new FakeText(text),
  createComment: (text: string) => new FakeComment(text),
  createRange: () => new FakeRange(),
  createTreeWalker(root: FakeNode, show: number) {
    const nodes = root.all.filter((node) => (node.nodeType === 3 && show & 4) || (node.nodeType === 1 && show & 1));
    return {
      currentNode: root,
      nextNode() {
        const next = nodes.shift() ?? null;
        if (next) this.currentNode = next;
        return next;
      }
    };
  },
  queryCommandState: () => false,
  execCommand(name: string, _?: boolean, value = '') {
    const left = name === 'insertText' && pastes.shift();
    if (left) {
      edit(() => (box().innerHTML = left));
      pick([0, 0]);
      return input('insertText');
    }
    if (name !== 'insertText' || !selection.range || box().contains(selection.range.startContainer)) return command(name, value);
    put(value);
    return true;
  }
});

const pixelsOf = (el: FakeElement | null): number =>
  el ? parseFloat(el.style.fontSize) || pixelsOf(el.parentElement) * (el.dataset.size === 'lg' ? 1.25 : 1) : 14;

class FakeInputEvent {
  type: string;
  inputType: string;
  isTrusted: boolean;
  target: FakeElement | null;
  constructor(type: string, { inputType }: { inputType: string }, target: FakeElement | null = null) {
    this.type = type;
    this.inputType = inputType;
    this.target = target;
    this.isTrusted = target !== null;
  }
}

const pastes: string[] = [];
const frames: (() => void)[] = [];
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  Node: FakeNode,
  Text: FakeText,
  Element: FakeElement,
  HTMLElement: FakeElement,
  HTMLIFrameElement: class {},
  HTMLInputElement: class {},
  InputEvent: FakeInputEvent,
  NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
  CompositionEvent: class {},
  TextEvent: class {},
  CSS: { escape: (name: string) => name },
  MutationObserver: class {
    observe() {}
    takeRecords = () => [];
    disconnect() {}
  },
  XMLSerializer: class {
    serializeToString = (el: FakeElement) => el.html;
  },
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
  DOMParser: class {
    parseFromString = (html: string) => ({ body: pageOf(html) });
  },
  getSelection: () => selection,
  getComputedStyle: (el: FakeElement) => ({ fontSize: `${pixelsOf(el)}px` }),
  requestAnimationFrame: (run: () => void) => frames.push(run),
  addEventListener: () => undefined,
  removeEventListener: () => undefined
});

const { createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { flushSync } = await import('react-dom');
const { RichText } = await import('../src/shared-components/about/RichText.tsx');
const { SIZE_EVENT } = await import('../src/shared-components/about/format.ts');

const host = new FakeElement('div');
page.body.append(host);
let root = createRoot(host as unknown as Element);
let shown = { md: '', editable: true };
type Step = { was: string; now: string; path: number[] };
let past: Step[] = [];
let ahead: Step[] = [];
let after: Spot[] = [[0, 0]];

export const box = () => host.children[0] as FakeElement;
export const html = () => box().innerHTML;
export const text = () => shown.md;
export const told: (string | null)[] = [];

export function show(md: string, editable = true) {
  shown = { md, editable };
  const onChange = (next: string) => (shown = { ...shown, md: next });
  flushSync(() => root.render(createElement(RichText, { id: 'box', label: 'text', placeholder: '', bar: false, kit: 'marks', md, editable, onChange, onFull: (what: string | null) => told.push(what) })));
}

export function open(md: string) {
  flushSync(() => root.unmount());
  root = createRoot(host as unknown as Element);
  [past, ahead] = [[], []];
  selection.range = null;
  show(md);
  told.length = 0;
}

const linesOf = () => box().querySelectorAll('p,li,blockquote');

function pointAt([line, letters]: Spot): Point {
  if (line < 0) return [box(), letters];
  const at = linesOf()[line] ?? linesOf().at(-1)!;
  let left = letters;
  for (const node of at.all) {
    if (!(node instanceof FakeText)) continue;
    if (left <= node.length) return [node, left];
    left -= node.length;
  }
  return [at, 0];
}

function spotOf([node, offset]: Point): Spot {
  if (node === box()) return [-1, offset];
  const line = linesOf().findIndex((one) => one.contains(node));
  const part = new FakeRange();
  part.from = [linesOf()[line] ?? box(), 0];
  part.to = [node, offset];
  return [line, part.toString().length];
}

export function pick(from: Spot, to = from) {
  selection.setBaseAndExtent(...pointAt(from), ...pointAt(to));
}

export const picked = () => [spotOf(selection.range!.from), spotOf(selection.range!.to)];

export const beyond = () => [selection.range!.from, selection.range!.to].map(([node, offset]) => Math.max(0, offset - node.size));

export function fire(type: string, about: object): boolean {
  let stopped = false;
  let prevented = false;
  const e = {
    type,
    target: box(),
    bubbles: true,
    cancelable: true,
    timeStamp: 1,
    preventDefault: () => (prevented = true),
    stopPropagation: () => (stopped = true),
    ...about
  };
  const path: FakeElement[] = [];
  for (let at: FakeElement | null = box(); at; at = at.parentElement) path.push(at);
  for (const [capture, way] of [
    [true, path.toReversed()],
    [false, path]
  ] as const)
    for (const el of way) for (const one of el.heard) if (!stopped && one.type === type && one.capture === capture) one.run(e);
  return !prevented;
}

const input = (inputType: string, data: string | null = null) => fire('input', { inputType, data });

function edit(change: () => void) {
  const was = html();
  change();
  past.push({ was, now: html(), path: [...pathOf(selection.range!.from[0]), selection.range!.from[1]] });
  ahead = [];
}

function breakAbove(line: FakeElement, at: FakeRange): FakeNode | null {
  const before = new FakeRange();
  before.from = [line, 0];
  before.to = at.from;
  const part = before.cloneContents();
  const signs = part.all.filter((one) => one.nodeName === 'BR' || (one instanceof FakeText && one.length > 0));
  return signs.at(-1)?.nodeName === 'BR' ? line.querySelectorAll('br')[part.querySelectorAll('br').length - 1]! : null;
}

function clear() {
  const at = selection.range!;
  const lines = linesOf();
  const [first, last] = [at.startContainer, at.endContainer].map((node) => lines.find((one) => one.contains(node)));
  const above = first && last && first !== last ? breakAbove(first, at) : null;
  at.deleteContents();
  if (!first || !last || first === last) return at;
  above?.remove();
  const cut = last.childNodes.findIndex((node) => node.nodeName === 'BR');
  const stays = cut >= 0 && cut < last.childNodes.length - 1;
  const moved = stays ? last.childNodes.slice(0, cut) : [...last.childNodes];
  if (stays) last.childNodes[cut]!.remove();
  first.append(...moved);
  for (const line of lines.slice(lines.indexOf(first) + 1, lines.indexOf(last) + (stays ? 0 : 1))) line.remove();
  for (const list of box().querySelectorAll('ul,ol')) if (!list.children.length) list.remove();
  return at;
}

function putLines(part: FakeFragment) {
  const at = clear();
  const line = linesOf().find((one) => one.contains(at.startContainer))!;
  const blocks = part.children.flatMap((one) => (one.matches('ul,ol') && line.matches('li') ? one.children : [one]));
  const last = blocks.at(-1)!;
  const rest = new FakeRange();
  rest.from = at.from;
  rest.to = [line, line.size];
  const tail = line.cloneNode() as FakeElement;
  tail.append(rest.cloneContents());
  rest.deleteContents();
  line.after(...blocks, ...(tail.textContent ? [tail] : []));
  if (!line.textContent) line.remove();
  selection.collapse(last, last.size);
}

function put(words: string) {
  const part = parsed(words);
  if (part.children.some((one) => one.matches('p,blockquote,ul,ol'))) {
    putLines(part);
    return;
  }
  const last = part.lastChild;
  clear().insertNode(part);
  if (last) selection.collapse(last instanceof FakeText ? last : last.parentNode!, last instanceof FakeText ? last.length : last.spot + 1);
}

const lastSpace = ([node, offset]: Point) => node instanceof FakeText && offset > 0 && node.data.slice(offset) === ' ';

function breakLine(marked = false) {
  const at = clear();
  const [text, offset] = at.from;
  if (lastSpace(at.from)) (text as FakeText).replaceData(offset, 1, '\u00a0 ');
  else if (engine.shows && text instanceof FakeText && offset > 0 && text.data[offset] === ' ') text.replaceData(offset, 1, '\u00a0');
  const line = linesOf().find((one) => one.contains(at.startContainer))!;
  const rest = new FakeRange();
  rest.from = at.from;
  rest.to = [line, line.size];
  const second = line.cloneNode() as FakeElement;
  second.append(rest.cloneContents());
  rest.deleteContents();
  line.after(second);
  for (const one of [line, second]) if (!one.textContent && !marked) one.replaceChildren(new FakeElement('br'));
  selection.collapse(second.textContent || marked ? second.all.find((node) => node instanceof FakeText)! : second, 0);
}

function landRow() {
  const line = linesOf().find((one) => one.contains(selection.range!.from[0]))!;
  const own = line.all.find((one) => one instanceof FakeText)!;
  for (const text of line.all.filter((one) => one instanceof FakeText && !one.length)) if (line.textContent) text.remove();
  for (const el of line.querySelectorAll('*').toReversed()) if (el.nodeName !== 'BR' && !el.childNodes.length) el.remove();
  const next = line.all.find((one) => one instanceof FakeText) as FakeText | undefined;
  const spaces = /^ +/.exec(next?.data ?? '')?.[0].length ?? 0;
  if (spaces) next!.replaceData(0, spaces, '');
  const link = (next ?? own).parentElement?.closest('a');
  if (link) {
    const spot = new FakeText('');
    if (next) link.before(spot);
    else link.replaceWith(spot);
    selection.collapse(spot, 0);
  } else selection.collapse(next ?? own, 0);
}

function loosen(words: string) {
  const { startContainer: text, startOffset, endContainer, endOffset } = selection.range!;
  if (!(text instanceof FakeText) || text !== endContainer || startOffset === endOffset || endOffset < text.length) return;
  const link = text.parentElement?.closest('a');
  const texts = linesOf()
    .find((one) => one.contains(text))!
    .all.filter((one) => one instanceof FakeText) as FakeText[];
  const next = texts[texts.indexOf(text) + 1];
  const marked = link && (text.parentElement !== link || !link.parentElement?.matches('p,li'));
  if (link && !(marked && /Chrom/.test(navigator.userAgent) && texts[0] === text && startOffset === 0 && /^.\n/.test(words))) return;
  const loses = link || /^\n+[^\n]+\n/.test(words) || (texts[0] === text && startOffset === 0 && /^[^\n]*[ \t][^\n]*\n/.test(words));
  if (loses && next?.data.startsWith('\u00a0')) next.replaceData(0, 1, ' ');
}

function eatLone(words: string) {
  const { startContainer, startOffset, endContainer: text, endOffset } = selection.range!;
  if (!(text instanceof FakeText) || (startContainer === text && startOffset === endOffset) || !/^[ \u00a0] *$/.test(text.data.slice(endOffset)) || !/^[^\n]*[ \t][^\n]*$/.test(words)) return;
  const row = new FakeRange();
  row.from = [linesOf().find((one) => one.contains(startContainer))!, 0];
  row.to = [startContainer, startOffset];
  if (row.cloneContents().textContent) return;
  const spaces = text.length - endOffset;
  if (text.data[endOffset] === ' ') text.replaceData(endOffset, spaces, '');
  else text.replaceData(text.length - 1, 1, '\u00a0');
}

function putSplit(words: string) {
  loosen(words);
  eatLone(words);
  for (const [i, line] of words.split('\n').entries()) {
    if (i) breakLine(true);
    if (i && line) landRow();
    if (line) put(line);
    else if (!i) clear();
  }
}

export const engine = { chrome: false, past: [0, 0], styles: false, lateAtDelete: false, splits: false, shows: false, tells: false, elsewhere: false };
let held: (() => void)[] | null = null;

function breakInside() {
  const { startContainer: node, startOffset: offset } = clear();
  const inside = node instanceof FakeText && offset < node.length;
  if (lastSpace([node, offset])) (node as FakeText).replaceData(offset, 1, '\u00a0 ');
  if (inside) node.splitText(offset);
  const mark = node.parentElement!;
  const end = mark.nodeName === 'A' && !inside ? mark : node;
  const next = end.nextSibling ?? mark.nextSibling;
  end.after(new FakeElement('br'));
  if (next instanceof FakeText) next.data = next.data.replace(/^ (?=.)/, '\u00a0');
  selection.collapse(end.parentNode!, end.spot + 2);
  if (!engine.chrome) return;
  const texts = box().all.filter((one) => one instanceof FakeText);
  const words = texts.slice(texts.indexOf(next as FakeText)).find((one) => one.data !== ' ');
  if (words) selection.collapse(words, 0);
}

function step(back: boolean) {
  const one = (back ? past : ahead).pop();
  if (!one) return;
  (back ? ahead : past).push(one);
  box().innerHTML = back ? one.was : one.now;
  if (after.length) pick(after[0]!, after[1]);
  else selection.collapse(one.path.slice(0, -1).reduce<FakeNode>((node, i) => node.childNodes[i]!, page.body), one.path.at(-1)!);
  const { from, to } = selection.range!;
  selection.setBaseAndExtent(from[0], from[1] + engine.past[0]!, to[0], to[1] + engine.past[1]!);
  const inputType = back ? 'historyUndo' : 'historyRedo';
  if (engine.elsewhere) elsewhere(inputType);
  else input(inputType);
}

export function elsewhere(inputType: string) {
  const link = new FakeElement('input');
  for (const one of page.heard) if (one.type === 'input') one.run(new FakeInputEvent('input', { inputType }, link));
}

function command(name: string, value: string) {
  if (engine.tells && name === 'insertText' && !fire('beforeinput', { inputType: name, data: value, getTargetRanges: () => [selection.range!.cloneRange()] })) return true;
  if (name === 'undo' || name === 'redo') step(name === 'undo');
  else if (name === 'insertHTML') edit(() => put(value));
  else if (name === 'insertText') edit(() => (engine.splits ? putSplit : put)(escaped(value, /[&<>]/g)));
  else if (name === 'insertParagraph') edit(() => breakLine());
  else if (name === 'insertLineBreak') edit(breakInside);
  else if (name === 'delete') edit(clear);
  else return false;
  const tell = () => input(name, name === 'insertText' ? value : null);
  if (['undo', 'redo'].includes(name)) return true;
  if (held) held.push(tell);
  else tell();
  return true;
}

export function press(inputType: string, data: string | null = null, over?: [Spot, Spot]): boolean {
  const target = selection.range!.cloneRange();
  if (over) {
    target.setStart(...pointAt(over[0]));
    target.setEnd(...pointAt(over[1]));
  }
  held = engine.lateAtDelete && inputType.startsWith('delete') ? [] : null;
  const own = fire('beforeinput', { inputType, data, getTargetRanges: () => [target] });
  const late = held ?? [];
  held = null;
  for (const tell of late) tell();
  if (own && inputType.startsWith('insert')) command(inputType, data ?? '');
  show(text());
  return own;
}

export function pasteAs(words: string, left: string) {
  pastes.push(left);
  fire('paste', { clipboardData: { getData: (type: string) => (type === 'text/plain' ? words : '') } });
  show(text());
}

export function paste(words: string) {
  fire('paste', { clipboardData: { getData: (type: string) => (type === 'text/plain' ? words : '') } });
  if (engine.splits && past.length) past.at(-1)!.now = html();
  show(text());
}

export function takeOut(inputType: string, from: Spot, to: Spot) {
  const own = press(inputType, null, [from, to]);
  if (!own) return false;
  edit(() => {
    pick(from, to);
    if (engine.splits) eatLone(' ');
    clear();
    pick(from);
  });
  input(inputType);
  show(text());
  return true;
}

export function dropHere(left: string) {
  edit(() => put(left));
  input('insertFromDrop');
  show(text());
}

export function rewrite(change: (html: string) => string) {
  box().innerHTML = change(html());
  past = past.map((step) => ({ ...step, was: change(step.was), now: change(step.now) }));
}

export function joinSteps(after = 0) {
  const kept = past.splice(past.length - after);
  const [first, last] = past.splice(-2);
  if (first && last) past.push({ ...last, was: first.was });
  past.push(...kept);
}

export function nextFrame() {
  while (frames.length) frames.shift()!();
  show(text());
}

export function firstHalf(back: boolean, ...left: Spot[]) {
  after = left;
  step(back);
}

export function undo(...left: Spot[]) {
  firstHalf(true, ...left);
  nextFrame();
}

export function redo(...left: Spot[]) {
  firstHalf(false, ...left);
  nextFrame();
}

export const happen = (type: string, about: object = {}) => fire(type, about);

export function composeInTwo(...steps: [...[words: string, left: string][], Spot]) {
  const caret = steps.pop() as Spot;
  let words = '';
  fire('compositionstart', { data: '' });
  for (const [data, left] of steps as [string, string][]) {
    words = data;
    edit(() => {
      box().innerHTML = left;
      pick(caret[1] > data.length ? [caret[0], data.length] : caret);
    });
    input('insertCompositionText', data);
  }
  fire('compositionend', { data: words });
  show(text());
}

export const compose = (words: string, left: string, caret: Spot) => composeInTwo([words, left], caret);

export function composeHere(...steps: string[]) {
  fire('compositionstart', { data: '' });
  const word = new FakeText('');
  edit(() => clear().insertNode(word));
  for (const data of steps) {
    word.data = data;
    selection.collapse(word, data.length);
    past.at(-1)!.now = html();
    input('insertCompositionText', data);
  }
  fire('compositionend', { data: steps.at(-1) });
  show(text());
}

export function resize(level: number) {
  for (const one of box().heard) if (one.type === SIZE_EVENT) one.run(new CustomEvent(SIZE_EVENT, { detail: level }));
  show(text());
}
