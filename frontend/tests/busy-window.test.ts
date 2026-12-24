import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

type Props = Record<string, unknown>;
type Press = (e: unknown) => void;
const nothing = () => undefined;
const TALL = 300;

class Box {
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
  addEventListener = nothing;
  removeEventListener = nothing;
  setAttribute = nothing;
  removeAttribute = nothing;
  setPointerCapture = nothing;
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

const page: Props = { nodeType: 9, nodeName: '#document', activeElement: null, addEventListener: nothing, removeEventListener: nothing, querySelector: () => null, querySelectorAll: () => [] };
const body = new Box('body', page);
const pops: (() => void)[] = [];
let entries: unknown[] = [null];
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
  HTMLIFrameElement: class {},
  HTMLElement: Box,
  CSS: { escape: (text: string) => text },
  matchMedia: (query: string) => ({ matches: query.includes('767.98') || query.includes('reduce'), addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: (name: string, run: () => void) => void (name === 'popstate' && pops.push(run)),
  removeEventListener: nothing,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});
Object.defineProperty(globalThis, 'history', {
  value: {
    get state() {
      return entries.at(-1);
    },
    pushState: (state: unknown) => void entries.push(state),
    replaceState: (state: unknown) => void entries.splice(-1, 1, state),
    back() {
      entries.pop();
      pops.forEach((run) => run());
    }
  }
});

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { ConfirmDialog } = await import('../src/shared-components/ConfirmDialog.tsx');
const { LinkDialog } = await import('../src/shared-components/shield/LinkDialog.tsx');

const settle = async () => {
  for (let i = 0; i < 3; i += 1) {
    flushSync(nothing);
    await new Promise((done) => setTimeout(done, 1));
  }
};
let drop = nothing as () => void;
afterEach(async () => {
  drop();
  await settle();
  entries = [null];
  body.children = [];
});

const WINDOWS = {
  confirm: (busy: boolean, onClose: () => void) => createElement(ConfirmDialog, { id: 'box', title: 'leave?', yes: 'leave', stayOpen: true, busy, onYes: nothing, onNo: onClose }),
  link: (busy: boolean, onClose: () => void) => createElement(LinkDialog, { id: 'box', title: 'new device', busy, onClose } as unknown as Parameters<typeof LinkDialog>[0])
};

for (const [name, draw] of Object.entries(WINDOWS)) {
  const start = async () => {
    const root = createRoot(new Box('div', page) as unknown as Element);
    let closed = 0;
    const show = async (busy: boolean) => {
      flushSync(() => root.render(draw(busy, () => (closed += 1))));
      await settle();
    };
    drop = () => flushSync(() => root.unmount());
    await show(false);
    const dialog = body.all().find((node) => node.nodeName === 'DIALOG')!;
    const pull = async (during: () => Promise<void> = async () => undefined) => {
      const grab = () => dialog.all().find((node) => 'data-sheet-grab' in node.props)!;
      const send = (what: string, y: number, t: number) => (grab().props[what] as Press)({ button: 0, pointerId: 1, clientY: y, timeStamp: t, currentTarget: grab() });
      send('onPointerDown', 0, 0);
      send('onPointerMove', 250, 100);
      await during();
      send('onPointerUp', 250, 200);
      await settle();
    };
    return { dialog, show, pull, closed: () => closed };
  };

  test(`${name}: a drag does nothing while the window works, and closes it after`, async () => {
    const { dialog, show, pull, closed } = await start();
    await show(true);
    await pull();
    assert.equal(dialog.style.transform, undefined);
    assert.equal(closed(), 0);
    await show(false);
    await pull();
    assert.equal(closed(), 1);
  });

  test(`${name}: work that starts under a held drag puts the window back`, async () => {
    const { dialog, show, pull, closed } = await start();
    await pull(() => show(true));
    assert.equal(dialog.style.transform, '');
    assert.equal(closed(), 0);
  });

  test(`${name}: back does nothing while the window works, and closes it after`, async () => {
    const { show, closed } = await start();
    await show(true);
    for (let i = 0; i < 3; i += 1) {
      history.back();
      await settle();
    }
    assert.equal(closed(), 0);
    assert.equal(entries.length, 2);
    await show(false);
    history.back();
    await settle();
    assert.equal(closed(), 1);
    assert.equal(entries.length, 1);
  });
}

test('the picture window tells back and the drag that it works', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/shared-components/AvatarDialog.tsx', import.meta.url)), 'utf8');
  assert.match(source, /useSheetBack\(\(\) => !busy && close\(\)\);/);
  assert.match(source, /<SheetGrab onDismiss=\{close\} busy=\{busy\} \/>/);
});
