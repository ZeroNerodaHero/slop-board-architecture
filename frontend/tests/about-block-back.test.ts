import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { AboutBlock } from '../src/infra/about-blocks.ts';
import { dropWindow, raiseWindow, stackOrder } from '../src/infra/window-stack.ts';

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
let steps: number[] = [];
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
    closest: () => null,
    matches: () => false,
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
  querySelectorAll: () => [],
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
    replaceState(state: State) {
      entries[index] = state;
    },
    back: () => void steps.push(-1),
    forward: () => void steps.push(1)
  }
});

const { createElement, useRef } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { BlockModal } = await import('../src/shared-components/about/BlockModal.tsx');
const { closesFirst } = await import('../src/shared-components/useLooseEscape.ts');
const { useStackLayer, useStackPlace } = await import('../src/shared-components/useStackedWindow.ts');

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
    while (steps.length > 0) {
      const to = index + steps.shift()!;
      if (to < 0 || to >= entries.length) continue;
      index = to;
      tell('popstate');
    }
  }
};
const back = async () => {
  steps.push(-1);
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

const lying = (what: string, zIndex: string) => {
  page.querySelectorAll = (asked: string) => (asked.split(', ').includes(what) ? [Object.assign(nodeOf('div'), { style: { zIndex }, matches: (one: string) => one === what })] : []);
};
const focusAt = (what: string, around = false) => {
  page.activeElement = Object.assign(nodeOf('button'), { closest: (asked: string) => (asked.split(', ').includes(what) ? Object.assign(nodeOf('div'), { contains: () => around }) : null) });
};

test('escape closes an open block over a chat, whatever behind it has the focus', async () => {
  for (const what of ['#notifications', '#friend-chat', '#about-canvas [data-block]']) {
    raiseWindow('dm');
    await start(false);
    focusAt(what);
    await escape();
    assert.equal(closed, 1, what);
    closed = 0;
  }
  await start(false);
  focusAt('#about-block-modal', true);
  await escape();
  assert.equal(closed, 0);
  focusAt('#somewhere-else');
  await escape();
  assert.equal(closed, 0);
  dropWindow('dm');
  page.activeElement = null;
});

test('a chat sheet under an open block leaves the escape to the block, one over it does not', async () => {
  raiseWindow('dm');
  await start(true);
  page.activeElement = page.body;
  lying('[data-sheet-open]', '51');
  await escape();
  assert.equal(closed, 0);
  lying('[data-sheet-open]', '50');
  await escape();
  assert.equal(closed, 1);
  await start(true);
  page.activeElement = page.body;
  lying('[data-drawer-open]', '51');
  await escape();
  assert.equal(closed, 1);
  lying('[data-drawer-open]', '49');
  await escape();
  assert.equal(closed, 2);
  page.querySelectorAll = () => [];
  dropWindow('dm');
  page.activeElement = null;
});

test('a window that changes its shape keeps its place, one that opens again comes to the front', async () => {
  const Shape = ({ open, small }: { open: boolean; small: boolean }) => {
    const ref = useRef<HTMLElement | null>(null);
    const sheet = useRef<HTMLDivElement | null>(null);
    useStackPlace('dm', open);
    useStackLayer(ref, 'dm', open && !small);
    useStackLayer(sheet, 'dm', open && small);
    return open ? createElement(small ? 'div' : 'section', { ref: small ? sheet : ref } as object) : null;
  };
  const show = (open: boolean, small: boolean) => flushSync(() => host.render(createElement(Shape, { open, small })));
  show(true, false);
  raiseWindow('notifications');
  show(true, true);
  assert.deepEqual(stackOrder(), ['dm', 'notifications']);
  show(true, false);
  assert.deepEqual(stackOrder(), ['dm', 'notifications']);
  show(false, false);
  assert.deepEqual(stackOrder(), ['notifications']);
  show(true, true);
  assert.deepEqual(stackOrder(), ['notifications', 'dm']);
  show(false, true);
  dropWindow('notifications');
});

test('a window waits for the ones over it that escape closes', () => {
  for (const id of ['dm', 'voice', 'notifications', 'perf'] as const) raiseWindow(id);
  assert.deepEqual((['dm', 'voice', 'notifications', 'perf'] as const).map(closesFirst), [true, true, false, false]);
  raiseWindow('dm');
  assert.deepEqual((['dm', 'notifications'] as const).map(closesFirst), [false, true]);
  for (const id of ['dm', 'voice', 'notifications', 'perf'] as const) dropWindow(id);
});

test('a drawer over a window holds its escape only while it is drawn', () => {
  for (const id of ['notifications', 'account', 'dm'] as const) raiseWindow(id);
  const holds = () => (['notifications', 'account', 'dm'] as const).map(closesFirst);
  dropWindow('dm');
  assert.deepEqual(holds().slice(0, 2), [false, false]);
  page.querySelector = (what: string) => (what === '[data-drawer-open]' ? nodeOf('div') : null);
  assert.deepEqual(holds().slice(0, 2), [true, false]);
  raiseWindow('notifications');
  assert.deepEqual(holds().slice(0, 2), [false, true]);
  page.querySelector = () => null;
  for (const id of ['notifications', 'account'] as const) dropWindow(id);
});

test('the open side panel of a computer does not hold the escape of a block', async () => {
  await start(false);
  page.activeElement = page.body;
  raiseWindow('account');
  await escape();
  assert.equal(closed, 1);
  dropWindow('account');
  page.activeElement = null;
});

test('escape stays with what lies over an open block, or has the focus', async () => {
  await start(false);
  page.activeElement = nodeOf('input');
  await escape();
  page.activeElement = page.body;
  for (const over of ['dialog:modal', '[data-drawer-open]', '[data-sheet-open]', '[data-emote-sheet]']) {
    lying(over, '');
    await escape();
    assert.equal(closed, 0, over);
  }
  page.querySelectorAll = () => [];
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
