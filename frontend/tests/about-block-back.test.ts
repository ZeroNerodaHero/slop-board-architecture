import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { AboutBlock } from '../src/infra/about-blocks.ts';
import { dropWindow, raiseWindow } from '../src/infra/window-stack.ts';

const STUBS: Record<string, string> = {
  'about/BlockView.tsx': 'export const BlockView = () => null;',
  'about/FormatTools.tsx': 'export const MarkRow = () => null;',
  'about/GridParts.tsx': 'export const KIND_ICON = {};',
  'about/ColorPick.tsx': 'export const ColorPick = () => null;',
  'about/ColorPop.tsx': 'export const popFocusables = () => []; export const ColorPop = () => { globalThis.seen.color = true; return null };',
  'shared-components/Segmented.tsx': 'export const Segmented = ({ id, open, onPress }) => { if (id === "about-set-color-target") Object.assign(globalThis.seen, { color: open !== null, press: () => onPress("ink") }); return null };'
};
registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.{1,2}\//.test(specifier) || !context.parentURL?.includes('/src/') || /\.\w+$/.test(specifier)) return next(specifier, context);
    try {
      return next(`${specifier}.ts`, context);
    } catch {
      return next(`${specifier}.tsx`, context);
    }
  },
  load(url, context, next) {
    const stub = Object.keys(STUBS).find((end) => url.endsWith(`/${end}`));
    if (stub) return { format: 'module', source: STUBS[stub]!, shortCircuit: true };
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

type State = Record<string, unknown> | null;
const seen = { color: false, press: () => undefined as void };
const nothing = () => undefined;
type Run = (e?: unknown) => void;
const heard = new Map<string, Set<Run>>();
const listen = (what: string, run: Run) => void heard.set(what, (heard.get(what) ?? new Set()).add(run));
const deaf = (what: string, run: Run) => void heard.get(what)?.delete(run);
const tell = (what: string, e?: unknown) => [...(heard.get(what) ?? [])].forEach((run) => run(e));
let entries: State[] = [];
let index = 1;
let steps = 0;
let phone = true;
class Box {}
const caret = { inside: false, on: true };
const inner = { open: false };
const nodeOf = (name: string): Record<string, unknown> =>
  Object.assign(new Box(), {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    textContent: '',
    ...Object.fromEntries(['focus', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing])),
    querySelector: (what: string) => (inner.open && what === '[aria-expanded="true"]' ? nodeOf('button') : null),
    querySelectorAll: () => [],
    contains: () => caret.inside
  });
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null,
  createElement: nodeOf,
  createElementNS: (_: string, name: string) => nodeOf(name),
  createTextNode: () => ({ nodeType: 3, ownerDocument: page }),
  querySelector: () => null,
  getElementById: () => null
};
Object.assign(page, { documentElement: nodeOf('html'), body: nodeOf('body') });
Object.assign(globalThis, {
  seen,
  window: globalThis,
  getSelection: () => ({ anchorNode: caret.on ? {} : null, removeAllRanges: () => void (caret.on = false) }),
  document: page,
  HTMLIFrameElement: class {},
  HTMLElement: Box,
  matchMedia: (query: string) => ({
    get matches() {
      return query.includes('767.98') && phone;
    },
    addEventListener: listen,
    removeEventListener: deaf
  }),
  addEventListener: listen,
  removeEventListener: deaf
});
Object.defineProperty(globalThis, 'history', {
  value: {
    get state() {
      return entries[index];
    },
    get length() {
      return entries.length;
    },
    pushState(state: State) {
      entries = [...entries.slice(0, index + 1), state];
      index += 1;
    },
    back: () => void (steps += 1)
  }
});

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { BlockModal } = await import('../src/shared-components/about/BlockModal.tsx');

const b = { id: 'one', kind: 'text', col: 1, row: 1, w: 4, h: 2, phone: 'full', fill: 'none', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', md: 'words' } as unknown as AboutBlock;
const host = createRoot(nodeOf('div') as unknown as HTMLElement);
let closed = 0;
const draw = (open: boolean) => {
  const props = { b, name: 'ann', meta: {} as never, small: phone, cell: () => null, onPatch: nothing, onPicture: nothing, onDuplicate: nothing, onRemove: nothing, onClose: close };
  flushSync(() => host.render(open ? createElement(BlockModal, props) : null));
};
const close = () => {
  closed += 1;
  draw(false);
};
const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    flushSync(nothing);
    await new Promise((done) => setTimeout(done, 2));
    for (; steps > 0; steps -= 1) {
      if (index === 0) continue;
      index -= 1;
      tell('popstate');
    }
  }
};
const back = async () => {
  steps += 1;
  await settle();
};
const start = async (onPhone: boolean) => {
  phone = onPhone;
  entries = [{ at: 'people' }, { at: 'page' }];
  index = 1;
  draw(true);
  await settle();
};
beforeEach(async () => {
  draw(false);
  await settle();
  closed = 0;
  Object.assign(seen, { color: false });
});

test('on a phone back closes the open block, the next back leaves the editor', async () => {
  await start(true);
  await back();
  assert.deepEqual([closed, index], [1, 1]);
  await back();
  assert.deepEqual([closed, index], [1, 0]);
});

test('back closes the color box of a block before the block', async () => {
  await start(true);
  flushSync(() => seen.press());
  await settle();
  assert.equal(seen.color, true);
  await back();
  assert.deepEqual([seen.color, closed], [false, 0]);
  await back();
  assert.deepEqual([closed, index], [1, 1]);
});

test('a block closed by its button leaves no step behind', async () => {
  await start(true);
  for (let i = 0; i < 20; i += 1) {
    close();
    await settle();
    assert.equal(index, 1);
    draw(true);
    await settle();
  }
  close();
  await settle();
  assert.deepEqual([index, entries.length], [1, 3]);
});

test('on a computer an open block takes no step', async () => {
  await start(false);
  assert.deepEqual([index, entries.length], [1, 2]);
  await back();
  assert.deepEqual([closed, index], [0, 0]);
});

test('a closed block takes its caret off the page, a caret elsewhere stays', async () => {
  for (const inside of [true, false]) {
    await start(false);
    Object.assign(caret, { inside, on: true });
    close();
    await settle();
    assert.equal(caret.on, !inside);
  }
  caret.inside = false;
});

const escape = async (more: object = {}) => {
  tell('keydown', { key: 'Escape', preventDefault: nothing, ...more });
  await settle();
};

for (const onPhone of [false, true])
  test(`escape closes an open block when the focus is nowhere, ${onPhone ? 'phone' : 'computer'}`, async () => {
    await start(onPhone);
    page.activeElement = page.body;
    await escape({ key: 'a' });
    await escape({ isComposing: true });
    await escape({ defaultPrevented: true });
    assert.equal(closed, 0);
    await escape();
    assert.equal(closed, 1);
    await escape();
    assert.equal(closed, 1);
    page.activeElement = null;
  });

test('escape stays with what lies over an open block, or has the focus', async () => {
  await start(false);
  page.activeElement = nodeOf('input');
  await escape();
  page.activeElement = page.body;
  for (const over of ['dialog:modal', '[data-drawer-open]', '[data-sheet-open]', '[data-emote-sheet]']) {
    page.querySelector = (what: string) => (what.split(', ').includes(over) ? nodeOf('div') : null);
    await escape();
    assert.equal(closed, 0, over);
  }
  page.querySelector = () => null;
  inner.open = true;
  await escape();
  inner.open = false;
  raiseWindow('dm');
  await escape();
  assert.equal(closed, 0);
  dropWindow('dm');
  await escape();
  assert.equal(closed, 1);
  page.activeElement = null;
});
