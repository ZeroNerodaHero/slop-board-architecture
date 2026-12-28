import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) || !context.parentURL?.includes('/src/')) return next(specifier, context);
    try {
      return next(`${specifier}.ts`, context);
    } catch {
      return next(`${specifier}.tsx`, context);
    }
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

export type Props = Record<string, unknown>;
export type Press = (e: unknown) => void;
export const nothing = () => undefined;
const TALL = 300;

export class Box {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  style: Record<string, unknown> = { setProperty: nothing, removeProperty: nothing };
  dataset: Record<string, string> = {};
  children: Box[] = [];
  parent: Box | null = null;
  open = false;
  nodeName: string;
  tagName: string;
  ownerDocument: unknown;
  constructor(name: string, owner: unknown) {
    this.nodeName = name.toUpperCase();
    this.tagName = this.nodeName;
    this.ownerDocument = owner;
  }
  get props() {
    const key = Object.keys(this).find((name) => name.startsWith('__reactProps'));
    return (this as unknown as Record<string, Props>)[key ?? ''] ?? {};
  }
  get parentElement() {
    return this.parent;
  }
  addEventListener = nothing;
  removeEventListener = nothing;
  setAttribute = (name: string) => void (name === 'open' && (this.open = true));
  removeAttribute = (name: string) => void (name === 'open' && (this.open = false));
  showPopover = nothing;
  setPointerCapture = nothing;
  getContext = () => null;
  focus = nothing;
  contains = () => false;
  querySelector = () => null;
  querySelectorAll = () => [];
  getBoundingClientRect = () => ({ top: 0, height: TALL });
  closest = (): Box | null => (this.nodeName === 'DIALOG' ? this : (this.parent?.closest() ?? null));
  removeChild = (child: Box) => void this.children.splice(this.children.indexOf(child), 1);
  insertBefore = (child: Box, before: Box | null) => {
    child.parent = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
  };
  appendChild = (child: Box) => this.insertBefore(child, null);
  all = (): Box[] => this.children.flatMap((child) => (child instanceof Box ? [child, ...child.all()] : []));
  showModal() {
    this.open = true;
  }
  close() {
    if (!this.open) return;
    this.open = false;
    (this.props.onClose as Press)({ target: this, currentTarget: this, stopPropagation: nothing });
  }
}

export const page: Props = { nodeType: 9, nodeName: '#document', activeElement: null, addEventListener: nothing, removeEventListener: nothing, querySelector: () => null, querySelectorAll: () => [] };
export const body = new Box('body', page);
const pops: (() => void)[] = [];
export const entries: unknown[] = [null];
Object.assign(page, {
  body,
  documentElement: new Box('html', page),
  createElement: (name: string) => new Box(name, page),
  createElementNS: (_: string, name: string) => new Box(name, page),
  createTextNode: () => ({ nodeType: 3, ownerDocument: page })
});
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  MutationObserver: class {
    observe = nothing;
    disconnect = nothing;
  },
  HTMLIFrameElement: class {},
  HTMLTextAreaElement: class {},
  HTMLInputElement: class {},
  HTMLElement: Box,
  CSS: { escape: (text: string) => text },
  matchMedia: (query: string) => ({ matches: query.includes('767.98') || query.includes('reduce'), addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: (name: string, run: () => void) => void (name === 'popstate' && pops.push(run)),
  removeEventListener: nothing,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});
const ahead: unknown[] = [];
Object.defineProperty(globalThis, 'history', {
  value: {
    get state() {
      return entries.at(-1);
    },
    pushState(state: unknown) {
      ahead.length = 0;
      entries.push(state);
    },
    replaceState: (state: unknown) => void entries.splice(-1, 1, state),
    back() {
      ahead.push(entries.pop());
      pops.forEach((run) => run());
    },
    forward() {
      if (ahead.length === 0) return;
      entries.push(ahead.pop());
      pops.forEach((run) => run());
    }
  }
});

export const { createElement } = await import('react');
export const { flushSync } = await import('react-dom');
export const { createRoot } = await import('react-dom/client');
export const settle = async () => {
  for (let i = 0; i < 3; i += 1) {
    flushSync(nothing);
    await new Promise((done) => setTimeout(done, 1));
  }
};

export const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100) {
    mock.timers.tick(Math.min(left, 100));
    flushSync(nothing);
    for (let i = 0; i < 4; i += 1) await new Promise((done) => setImmediate(done));
  }
};

export const find = (id: string) => body.all().find((node) => node.props.id === id);
export const press = async (id: string) => {
  (find(id)!.props.onClick as Press)({ target: find(id), currentTarget: find(id), stopPropagation: nothing, preventDefault: nothing });
  await wait(50);
};
export const clear = () => {
  entries.splice(0, entries.length, null);
  body.children = [];
};

export function mount() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const top = new Box('div', page);
  const root = createRoot(top as unknown as Element, { onUncaughtError: (err) => console.error(err) });
  return {
    root: top,
    draw: async (what: import('react').ReactNode) => {
      flushSync(() => root.render(what));
      await wait(50);
    },
    drop: async () => {
      flushSync(() => root.unmount());
      await wait(50);
      mock.timers.reset();
      clear();
    }
  };
}
