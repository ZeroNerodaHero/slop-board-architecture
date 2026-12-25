import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { AboutBlock, AboutPage, BlockKind, GridPreset, Rect } from '../src/infra/about-blocks.ts';
import type { AboutDesk as Desk } from '../src/infra/about-desk.ts';
import { blankBlock, cellPx, gapFor, overlaps, startRows } from '../src/infra/about-blocks.ts';

const NOTHING = '() => null';
const STUBS: Record<string, string> = {
  'about/EditorCell.tsx': 'export const EditorCell = ({ b, on, h }) => { globalThis.seen.cells.set(b.id, { b, on }); globalThis.seen.hand = h; return null };',
  'about/AboutGrid.tsx':
    'import { createElement, useEffect, useReducer } from "react"; export const PHONE_AT = 560; export const useWidth = () => { const [, again] = useReducer((n) => n + 1, 0); useEffect(() => { const watch = new ResizeObserver(again); watch.observe(); return () => watch.disconnect() }, []); return globalThis.seen.wide }; export const GridFrame = ({ gridRef, onPointerDown, children }) => { globalThis.seen.gridDown = onPointerDown; return createElement("grid", { ref: gridRef }, children) };',
  'about/GridParts.tsx': `export const KIND_ICON = {}; export const buzz = () => undefined; export const drawFoot = buzz; export const drawHoverKnock = buzz; export const drawKnock = buzz; export const geoOf = (width, cols, rows) => ({ pitch: width / cols, cell: width / cols, gap: 0, cols, rows }); export const CellCursor = ${NOTHING}; export const Footprint = ({ bad }) => { globalThis.seen.footBad = bad; return null }; export const HoverMark = ${NOTHING}; export const MarkerLayer = ${NOTHING}; export const CellPicker = ({ onPick }) => { globalThis.seen.pick = onPick; return null };`,
  'about/AboutPreview.tsx': 'export const AboutPreview = ({ blocks }) => { globalThis.seen.preview = blocks; return null };',
  'about/AboutSheet.tsx': 'export const AboutSheet = ({ children }) => children;',
  'about/AboutSettings.tsx': 'export const AboutSettings = ({ onDensity }) => { globalThis.seen.grid = onDensity; return null };',
  'about/BlockActions.tsx': 'export const BlockActions = ({ onDuplicate }) => { globalThis.seen.duplicate = onDuplicate; return null };',
  'about/BlockDock.tsx': 'export const BlockDock = ({ onDuplicate }) => { globalThis.seen.duplicate = onDuplicate; return null };',
  'about/BlockModal.tsx': 'export const BlockModal = ({ b }) => { globalThis.seen.settings = b.id; return null };',
  'about/BlockView.tsx': `export const BlockView = ${NOTHING};`,
  'about/PresetParts.tsx': `export const splitSide = (name) => name; export const SplitPublish = ${NOTHING};`,
  'shared-components/Button.tsx': 'export const buttonClassName = () => ""; export const Button = ({ id, onClick }) => { globalThis.seen.buttons.set(id, onClick); return null };',
  'shared-components/ConfirmDialog.tsx': `export const ConfirmDialog = ${NOTHING};`,
  'shared-components/MenuButton.tsx': `export const MenuButton = ${NOTHING};`,
  'shared-components/NoticeDialog.tsx': `export const NoticeDialog = ${NOTHING}; export const TextNotice = ${NOTHING};`,
  'shared-components/Tooltip.tsx': `export const Tooltip = ${NOTHING};`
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

type Hand = { startMove: (e: unknown, id: string) => void; keyDown: (e: unknown, b: AboutBlock, on: boolean) => void; gripBlur: (b: AboutBlock) => void; patch: (id: string, part: Partial<AboutBlock>) => void; sizeHeld: (id: string, stop: (() => void) | null) => void };
type Seen = {
  wide: number;
  cells: Map<string, { b: AboutBlock; on: boolean }>;
  buttons: Map<string, () => void>;
  hand: Hand | null;
  gridDown: ((e: unknown) => void) | null;
  pick: ((kind: BlockKind) => void) | null;
  duplicate: (() => void) | null;
  preview: AboutBlock[] | null;
  settings: string | null;
  footBad?: boolean;
  grid: ((preset: GridPreset) => void) | null;
};
const COLS = 16;
const GAP = gapFor(COLS);
const NARROW = 800;
const ROOMY = 1200;
const PHONE = 390;
const WORDS_PX = 200;
let manyPx = WORDS_PX;
const nothing = () => undefined;
let desk: Desk;
const seen: Seen = { wide: NARROW, cells: new Map(), buttons: new Map(), hand: null, gridDown: null, pick: null, duplicate: null, preview: null, settings: null, grid: null };
const pitch = () => cellPx(seen.wide, COLS) + GAP;
let jumped: number | null = null;
let locked = false;
const wideNow = () => jumped ?? seen.wide;
const colsNow = () => desk?.latestCols.current ?? COLS;
const layoutPitch = () => cellPx(wideNow() === PHONE ? NARROW : wideNow(), colsNow()) + gapFor(colsNow());
const wordsPx = (b: AboutBlock) => (b.md === 'many words' || b.title === 'many words' ? manyPx : 20);
const rowsNeeded = (b: AboutBlock) => Math.ceil((wordsPx(b) + gapFor(colsNow())) / layoutPitch());

const watchers = new Set<() => void>();
const hears = new Map<string, Set<(e: unknown) => void>>();
const tell = (type: string, e: Record<string, unknown>) => [...(hears.get(type) ?? [])].forEach((run) => run({ type, preventDefault: nothing, stopPropagation: nothing, target: null, ...e }));
class Watcher {
  private readonly run: () => void;
  constructor(run: () => void) {
    this.run = run;
  }
  observe() {
    watchers.add(this.run);
  }
  unobserve() {}
  disconnect() {
    watchers.delete(this.run);
  }
}
class Box {}
let gridNode: { dataset: Record<string, string> } | null = null;
const fitNodes = new Map<string, { style: { height: string }; clientHeight: number; scrollHeight: number }>();
const fitNode = (id: string) => {
  const node = fitNodes.get(id) ?? {
    style: { height: '' },
    get clientHeight() {
      return parseFloat(this.style.height) || seen.cells.get(id)!.b.h * layoutPitch() - gapFor(colsNow());
    },
    get scrollHeight() {
      const { b } = seen.cells.get(id)!;
      const hides = b.fill === 'accent' || b.fill === 'image' || b.kind === 'panel' || b.kind === 'schedule';
      return hides && gridNode?.dataset.fitting === undefined ? this.clientHeight : Math.max(this.clientHeight, wordsPx(b));
    }
  };
  fitNodes.set(id, node);
  return node;
};
const cellNode = (id: string) => ({
  focus: nothing,
  scrollIntoView: nothing,
  getBoundingClientRect: () => {
    const { b } = seen.cells.get(id)!;
    return { left: (b.col - 1) * pitch(), top: (b.row - 1) * pitch(), width: b.w * pitch(), height: b.h * pitch() };
  }
});
const nodeOf = (name: string): Record<string, unknown> =>
  Object.assign(new Box(), {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    textContent: '',
    ...Object.fromEntries(
      ['focus', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild', 'setPointerCapture', 'releasePointerCapture'].map((what) => [what, nothing])
    ),
    hasPointerCapture: () => false,
    matches: () => true,
    querySelector: (what: string) => {
      const id = /^\[data-block="([^"]+)"\]/.exec(what)?.[1];
      if (!id || !seen.cells.has(id)) return null;
      return what.endsWith('[data-fit]') ? fitNode(id) : cellNode(id);
    },
    querySelectorAll: () => [],
    contains: () => false,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: wideNow(), height: 40 * pitch() })
  });
const fontsToCome: (() => void)[] = [];
const fontArrives = () => act(() => fontsToCome.shift()!());
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null,
  createElement: (name: string) => {
    const node = nodeOf(name);
    if (name === 'grid') gridNode = node as unknown as typeof gridNode;
    return node;
  },
  createElementNS: (_: string, name: string) => nodeOf(name),
  createTextNode: () => ({ nodeType: 3, ownerDocument: page }),
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  visibilityState: 'visible',
  fonts: []
};
Object.assign(page, { documentElement: {
    ...nodeOf('html'),
    get clientWidth() {
      return wideNow();
    },
    classList: { toggle: nothing, add: nothing, remove: nothing }
  }, body: nodeOf('body') });
const disk = new Map<string, string>();
const frames: (() => void)[] = [];
Object.assign(globalThis, {
  seen,
  window: globalThis,
  document: page,
  localStorage: {
    get length() {
      return disk.size;
    },
    key: (i: number) => [...disk.keys()][i] ?? null,
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => void disk.set(key, value),
    removeItem: (key: string) => void disk.delete(key)
  },
  location: new URL('http://localhost/'),
  CSS: { escape: (text: string) => text },
  getComputedStyle: () => ({ overflowY: locked ? 'hidden' : '' }),
  HTMLIFrameElement: class {},
  HTMLElement: Box,
  Element: Box,
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: (type: string, run: (e: unknown) => void) => void hears.set(type, (hears.get(type) ?? new Set()).add(run)),
  removeEventListener: (type: string, run: (e: unknown) => void) => void hears.get(type)?.delete(run),
  dispatchEvent: nothing,
  innerWidth: 1280,
  innerHeight: 4000,
  scrollY: 0,
  requestAnimationFrame: (run: () => void) => frames.push(run),
  cancelAnimationFrame: nothing
});

type Sent = { cols: number; blocks: AboutBlock[] };
let sent: Sent[] = [];
const says = (body: unknown) => Response.json(body);
const pageOf = (blocks: AboutBlock[]) => ({ blocks, cols: COLS, pcols: 3, avatar: null, joined: null, followers: 1, socials: { layout: 'row', size: 'medium', links: [] }, changed: false }) as unknown as AboutPage;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/');
  if (pathname.endsWith('/presets')) return says({ slots: [null, null, null] });
  if (init?.method !== 'PUT') return says({});
  const body = JSON.parse(String(init.body)) as Sent;
  sent.push(body);
  return says({ ...pageOf(body.blocks), changed: true });
}) as typeof fetch;

const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { setTextSize } = await import('../src/infra/atoms/settings-atoms.ts');
const { store } = await import('../src/infra/store.ts');
const { AboutDesk } = await import('../src/infra/about-desk.ts');
const { AboutEditor } = await import('../src/shared-components/about/AboutEditor.tsx');

const TALL = { col: 1, row: 1, w: 6, h: 3 };
const SMALL = { col: 1, row: 12, w: 6, h: 2 };
const WHOLE_ROW = { col: 1, row: 1, w: COLS, h: 3 };
const text = (id: string, at: Rect, md: string) => blankBlock('text', { id, ...at, md });
const tall = (at: Rect = TALL) => text('tall', at, 'many words');
const small = (at: Rect = SMALL) => text('small', at, 'one');

const cleanups: (() => void)[] = [];
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((done) => setImmediate(done));
};
const until = async (ready: () => boolean, what: string) => {
  for (const end = Date.now() + 20_000; !ready() && Date.now() < end; ) await new Promise((done) => setTimeout(done, 10));
  assert.ok(ready(), `never: ${what}`);
};
const act = async (run: () => void) => {
  flushSync(run);
  await settle();
};
const opened = async (blocks: AboutBlock[], wide = NARROW) => {
  seen.wide = wide;
  desk = new AboutDesk('ann', pageOf(blocks));
  const root = createRoot(nodeOf('div') as unknown as Element);
  const editor = createElement(AboutEditor, { name: 'ann', desk, meta: pageOf([]) as never, onClose: nothing });
  cleanups.push(() => flushSync(() => root.unmount()));
  await act(() => root.render(createElement(Provider, { store }, editor)));
};
const widened = (wide: number) =>
  act(() => {
    seen.wide = wide;
    watchers.forEach((run) => run());
  });
const key = (id: string, name: string, more: Record<string, unknown> = {}) =>
  act(() => {
    const at = {};
    const { b, on } = seen.cells.get(id)!;
    seen.hand!.keyDown({ key: name, target: at, currentTarget: at, preventDefault: nothing, stopPropagation: nothing, ...more }, b, on);
  });
const mouse = (x: number, y: number) => ({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, timeStamp: 1, target: null, preventDefault: nothing });
const middle = (id: string) => {
  const { b } = seen.cells.get(id)!;
  return { x: (b.col - 0.5) * pitch(), y: (b.row - 0.5) * pitch() };
};
const held = (id: string) => act(() => seen.hand!.startMove(mouse(middle(id).x, middle(id).y), id));
const dragged = async (id: string, cols: number, rows: number) => {
  const { x, y } = middle(id);
  await held(id);
  await act(() => tell('pointermove', mouse(x + (cols * pitch()) / 2, y + (rows * pitch()) / 2)));
  await act(() => tell('pointermove', mouse(x + cols * pitch(), y + rows * pitch())));
  await act(() => tell('pointerup', mouse(x + cols * pitch(), y + rows * pitch())));
};
const cellMouse = (col: number, row: number) => ({ ...mouse((col - 0.5) * pitch(), (row - 0.5) * pitch()), currentTarget: { contains: () => false } });
const pressedCell = async (from: [number, number], to = from) => {
  await act(() => seen.gridDown!(cellMouse(...from)));
  if (to !== from) await act(() => tell('pointermove', cellMouse(...to)));
  await act(() => tell('pointerup', cellMouse(...to)));
  assert.ok(seen.pick, 'pressing a free cell offers the kinds of block');
};

const saved = (id: string) => desk.latest.current.find((b) => b.id === id)!;
const drawn = () => desk.latest.current.map((b) => seen.cells.get(b.id)!.b);
const drawnAt = (id: string) => seen.cells.get(id)!.b;
const added = () => desk.latest.current.filter((b) => b.id !== 'tall' && b.id !== 'small');
const wholeWords = (when: string) => {
  const all = drawn();
  all.forEach((b, i) => {
    assert.ok(b.h >= rowsNeeded(b), `${when}, the words of the ${b.id} block are cut: it is drawn ${b.h} rows and its words need ${rowsNeeded(b)}`);
    all.slice(i + 1).forEach((c) => assert.ok(!overlaps(b, c), `${when}, the ${b.id} and ${c.id} blocks lie on top of each other`));
  });
};
const savedHeight = async (id: string, h: number, when: string, name = id) => {
  await until(() => sent.length > 0, 'the change is saved');
  assert.equal(sent.at(-1)!.blocks.find((b) => b.id === id)!.h, h, `${when}, every visitor gets the ${name} block at the height it is drawn here, not the height it had`);
};
const startsTaller = () => {
  assert.equal(saved('tall').h, 3);
  assert.ok(drawnAt('tall').h > 3, 'the tall block is drawn taller than it is saved');
  wholeWords('before anything is pressed');
};

beforeEach(() => {
  sent = [];
  fontsToCome.length = 0;
  page.fonts = [1, 2].map(() => ({ status: 'loading', loaded: new Promise<void>((done) => fontsToCome.push(done)) }));
  frames.length = 0;
  jumped = null;
  locked = false;
  manyPx = WORDS_PX;
  disk.clear();
  hears.clear();
  fitNodes.clear();
  seen.cells.clear();
  seen.buttons.clear();
  Object.assign(seen, { hand: null, gridDown: null, pick: null, duplicate: null, preview: null, settings: null, grid: null });
  setTextSize(100);
  store.set(meAtom, 'ann');
  store.set(myIdAtom, 'id-ann');
});
afterEach(async () => {
  cleanups.splice(0).forEach((run) => run());
  await settle();
});
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref());

for (const [where, wide] of [
  ['a computer', NARROW],
  ['a phone', PHONE]
] as const) {
  test(`on ${where}, a small block moved up with alt and arrow stops under the words above it`, async () => {
    await opened([tall(), small()], wide);
    startsTaller();
    for (let i = 0; i < SMALL.row; i++) await key('small', 'ArrowUp', { altKey: true });
    wholeWords('after alt and arrow up');
    assert.equal(saved('small').row, drawnAt('tall').row + drawnAt('tall').h, 'the small block stops right under the drawn box');
    await savedHeight('tall', 3, 'after a neighbour moved');
  });
}

test('a small block carried by keyboard or mouse is not dropped on words drawn above it', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await key('small', 'm');
  for (let i = 0; i < SMALL.row - 4; i++) await key('small', 'ArrowUp');
  await key('small', 'm');
  wholeWords('after a keyboard drop on the words');
  await key('small', 'Escape');
  await dragged('small', 0, 4 - SMALL.row);
  wholeWords('after a mouse drop on the words');
  assert.equal(saved('small').row, SMALL.row, 'the small block stays where it was');
});

test('a block added in a cell beside taller words takes only the free columns', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await pressedCell([10, 4]);
  await act(() => seen.pick!('text'));
  assert.equal(added().length, 1, 'a press on a free cell and on text adds nothing');
  assert.deepEqual([added()[0]!.col, added()[0]!.row, added()[0]!.w], [7, 4, 10]);
  wholeWords('after adding in a cell');
});

test('a block is not added on a place that words grew over while the kinds were on screen', async () => {
  await opened([tall(), small()], ROOMY);
  assert.equal(drawnAt('tall').h, 3);
  await pressedCell([1, 5], [4, 5]);
  await widened(NARROW);
  startsTaller();
  assert.ok(drawnAt('tall').h >= 5, 'the words now reach the chosen cells');
  await act(() => seen.pick!('text'));
  wholeWords('after adding on cells the words grew over');
  assert.equal(added().length, 0);
});

test('a block added at the bottom on a phone lands under the last words', async () => {
  await opened([tall()], PHONE);
  startsTaller();
  await act(() => seen.buttons.get('about-add')!());
  await act(() => seen.buttons.get('about-pick-text')!());
  assert.equal(added().length, 1, 'add and text put no block on the page');
  assert.deepEqual([added()[0]!.row, added()[0]!.h], [drawnAt('tall').h + 1, startRows('text', COLS)]);
  wholeWords('after adding at the bottom');
});

test('a block added on a phone lands beside the blocks when the page reaches its last row', async () => {
  await opened([1, 33, 65, 97, 129].map((row, i) => text(i === 0 ? 'small' : `part${i}`, { col: 1, row, w: 6, h: 32 }, 'one')), PHONE);
  await act(() => seen.buttons.get('about-add')!());
  await act(() => seen.buttons.get('about-pick-text')!());
  assert.equal(desk.latest.current.length, 6, 'add and text put no block on the page');
  const { col, row, w, h } = desk.latest.current.at(-1)!;
  assert.deepEqual({ col, row, w, h }, { col: 7, row: 1, w: 10, h: startRows('text', COLS) });
  wholeWords('after adding beside the blocks');
});

test('a duplicate lands under the words of its original and keeps the saved height', async () => {
  await opened([tall(WHOLE_ROW)]);
  startsTaller();
  await act(() => seen.duplicate!());
  assert.equal(added().length, 1, 'duplicate puts no copy on the page');
  wholeWords('after a duplicate');
  await savedHeight(added()[0]!.id, 3, 'after a duplicate', 'new');
  await savedHeight('tall', 3, 'after a duplicate');
});

test('undo that takes a block away closes its settings for good', async () => {
  const again = (shiftKey: boolean) => act(() => tell('keydown', { key: 'z', ctrlKey: true, shiftKey }));
  await opened([small()]);
  await act(() => seen.duplicate!());
  const { id } = added()[0]!;
  await key(id, 'Enter');
  assert.equal(seen.settings, id, 'enter opens the settings of the new block');
  await again(false);
  assert.equal(added().length, 0, 'undo takes the new block away');
  seen.settings = null;
  await again(true);
  assert.equal(added().length, 1, 'redo puts the new block back');
  assert.equal(seen.settings, null, 'redo opens the settings by itself');
  await key(id, 'Enter');
  await again(false);
  await key('small', 'Delete');
  assert.equal(desk.latest.current.length, 0, 'delete does nothing on another block');
});

test('undo that keeps the block keeps its settings open', async () => {
  await opened([small()]);
  await act(() => seen.hand!.patch('small', { md: 'two' }));
  await key('small', 'Enter');
  seen.settings = null;
  await act(() => tell('keydown', { key: 'z', ctrlKey: true }));
  assert.equal(saved('small').md, 'one');
  assert.equal(seen.settings, 'small');
});

test('a block picked up and dropped with the keyboard keeps its saved height', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await key('tall', 'm');
  await key('tall', 'ArrowRight');
  await key('tall', 'm');
  assert.equal(saved('tall').col, 2);
  wholeWords('after a keyboard drop');
  await savedHeight('tall', 3, 'after a keyboard drop');
});

test('a block dropped with the mouse keeps its saved height', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await dragged('tall', 4, 1);
  assert.deepEqual([saved('tall').col, saved('tall').row], [5, 2]);
  wholeWords('after a mouse drop');
  await savedHeight('tall', 3, 'after a mouse drop');
});

test('the preview shows the saved boxes, as a visitor gets them', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await act(() => seen.buttons.get('about-preview')!());
  assert.deepEqual(
    seen.preview?.map((b) => b.h),
    [3, 2],
    'the preview shows a box taller than visitors get'
  );
});

test('an undo while a block is held leaves nothing of the change to save', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await held('tall');
  await until(() => !seen.cells.get('tall')!.on, 'a block held with the mouse lifts');
  await key('tall', 'ArrowRight', { altKey: true, shiftKey: true });
  assert.equal(saved('tall').w, 7);
  await act(() => tell('keydown', { key: 'z', ctrlKey: true }));
  assert.equal(saved('tall').w, 6);
  await act(() => tell('pointerup', mouse(middle('tall').x, middle('tall').y)));
  assert.equal(saved('tall').h, 3, 'letting go after an undo makes the block taller for every visitor');
  assert.deepEqual([desk.past.length, desk.future.length], [0, 1], 'undo is still lit, or redo is gone, after everything was undone');
  wholeWords('after an undo');
});

for (const lifted of [false, true])
  test(`an undo with the mouse down ${lifted ? 'after' : 'before'} the block lifts leaves its box as tall as its words`, async () => {
    await opened([tall(), small()]);
    startsTaller();
    await held('tall');
    if (lifted) await until(() => !seen.cells.get('tall')!.on, 'a block held with the mouse lifts');
    await key('tall', 'ArrowRight', { altKey: true, shiftKey: true });
    await act(() => tell('keydown', { key: 'z', ctrlKey: true }));
    await act(() => tell('pointerup', mouse(middle('tall').x, middle('tall').y)));
    wholeWords('after an undo with the mouse down');
    assert.equal(saved('tall').h, 3);
    assert.deepEqual([desk.past.length, desk.future.length], [0, 1]);
  });

test('a key that moves a lifted block ends the drag, so there is one undo step', async () => {
  await opened([tall(), small()]);
  startsTaller();
  const { row } = saved('small');
  const { x, y } = middle('small');
  await held('small');
  await act(() => tell('pointermove', mouse(x + 8 * pitch(), y)));
  await key('small', 'ArrowDown', { altKey: true });
  await act(() => tell('pointerup', mouse(x + 8 * pitch(), y)));
  assert.deepEqual([saved('small').col, saved('small').row], [1, row + 1], 'letting go drops the block after a key already moved it');
  assert.equal(desk.past.length, 1);
  wholeWords('after a key on a lifted block');
});

test('a redo with the mouse down brings the block back as tall as its words', async () => {
  await opened([tall(), small()]);
  startsTaller();
  await held('tall');
  await key('tall', 'ArrowLeft', { altKey: true, shiftKey: true });
  const fitted = saved('tall').h;
  assert.ok(fitted > 3, 'the block a person makes narrower is not saved as tall as its words');
  await act(() => tell('keydown', { key: 'z', ctrlKey: true }));
  await act(() => tell('keydown', { key: 'z', ctrlKey: true, shiftKey: true }));
  await act(() => tell('pointerup', mouse(middle('tall').x, middle('tall').y)));
  assert.deepEqual([saved('tall').w, saved('tall').h], [5, fitted]);
  assert.deepEqual([desk.past.length, desk.future.length], [1, 0]);
  wholeWords('after a redo with the mouse down');
});

const untouched = () => {
  assert.deepEqual([saved('tall').h, desk.past.length, sent.length], [3, 0, 0], 'measuring again edits or saves the page');
};

test('a font that arrives late makes a box as tall as its words again', async () => {
  await opened([tall(), small()]);
  startsTaller();
  const { h } = drawnAt('tall');
  manyPx = WORDS_PX * 1.5;
  await fontArrives();
  assert.ok(drawnAt('tall').h > h, 'the box is not measured again');
  wholeWords('after a late font');
  untouched();
});

test('a window that jumps there and back in one frame leaves no box at the other size', async () => {
  await opened([tall(), small()]);
  startsTaller();
  jumped = ROOMY;
  frames.length = 0;
  await fontArrives();
  assert.equal(drawnAt('tall').h, 3, 'the words do not fit at the other width');
  jumped = null;
  await act(() => frames.splice(0).forEach((run) => run()));
  wholeWords('after a jump there and back');
  untouched();
  frames.length = 0;
  await fontArrives();
  assert.equal(frames.length, 0, 'a steady width is measured on every frame');
});

for (const fill of ['accent', 'image'] as const)
  test(`a heading on ${fill} grows here only, visitors keep the height it was given`, async () => {
    const banner = blankBlock('heading', { id: 'tall', ...TALL, fill, title: 'many words' });
    await opened([banner, small()]);
    startsTaller();
    await key('tall', 'ArrowLeft', { altKey: true, shiftKey: true });
    assert.deepEqual([saved('tall').w, saved('tall').h, desk.past.length], [5, 3, 1]);
    wholeWords('after the heading is made narrower');
    await key('tall', 'ArrowDown', { altKey: true, shiftKey: true });
    const { h } = drawnAt('tall');
    assert.equal(saved('tall').h, h, 'a height the person picks is not saved');
  });

test('a coloured heading drawn taller gets shorter for visitors, and at one row nothing more is saved', async () => {
  await opened([blankBlock('heading', { id: 'tall', ...TALL, fill: 'accent', title: 'many words' }), small()]);
  startsTaller();
  const shorter = () => key('tall', 'ArrowUp', { altKey: true, shiftKey: true });
  await shorter();
  assert.equal(saved('tall').h, 2);
  wholeWords('after the heading is made shorter');
  await shorter();
  assert.equal(saved('tall').h, 1);
  await act(() => tell('keydown', { key: 'z', ctrlKey: true }));
  const steps = [desk.past.length, desk.future.length];
  await act(() => tell('keydown', { key: 'z', ctrlKey: true, shiftKey: true }));
  assert.deepEqual([saved('tall').h, desk.past.length], [1, steps[0]! + 1]);
  const page = desk.latest.current;
  await shorter();
  assert.equal(desk.latest.current, page, 'a height that cannot change is an edit');
  assert.equal(desk.past.length, steps[0]! + 1);
  wholeWords('after nothing more changes');
});

const PLAIN = { col: 1, row: 1, w: 6, h: 3 };
const OTHER = { col: 10, row: 1, w: 3, h: 3 };
const plain = (at: Rect = PLAIN) => text('plain', at, 'one');
const other = (at: Rect = OTHER) => text('other', at, 'two');
const placeOf = (id: string) => {
  const { col, row, w, h } = saved(id);
  return { col, row, w, h };
};
const apart = (when: string) => {
  const all = desk.latest.current;
  all.forEach((b, i) => all.slice(i + 1).forEach((c) => assert.ok(!overlaps(b, c), `${when}, the ${b.id} and ${c.id} blocks lie on top of each other, so the page is not saved any more`)));
};
const cornerHeld = async (id: string, shown: Rect) => {
  let on = true;
  await act(() =>
    seen.hand!.sizeHeld(id, () => {
      on = false;
    })
  );
  return async () => {
    if (on) await act(() => seen.hand!.patch(id, shown));
    await act(() => seen.hand!.sizeHeld(id, null));
  };
};

for (const [way, drop] of [
  ['with m', () => key('plain', 'm')],
  ['by moving on with tab', () => act(() => seen.hand!.gripBlur(drawnAt('plain')))]
] as const) {
  test(`a block dropped ${way} while the mouse sizes another one ends the sizing`, async () => {
    await opened([plain({ ...PLAIN, row: 8 }), other({ ...PLAIN })]);
    await key('plain', 'm');
    const release = await cornerHeld('other', { ...PLAIN, h: 6 });
    for (let i = 0; i < 3; i++) await key('plain', 'ArrowUp');
    await drop();
    await release();
    apart(`after a drop ${way} with a corner held`);
    assert.deepEqual([placeOf('plain').row, placeOf('other').h], [5, 3], 'the dropped block moves and the other one keeps its size');
  });

  test(`a block dropped ${way} on cells another block has taken since stays where it was`, async () => {
    await opened([plain({ ...PLAIN, row: 8 }), other({ ...PLAIN })]);
    await key('plain', 'm');
    for (let i = 0; i < 3; i++) await key('plain', 'ArrowUp');
    await (await cornerHeld('other', { ...PLAIN, h: 6 }))();
    assert.equal(placeOf('other').h, 6, 'the other block is made taller');
    await drop();
    apart(`after a drop ${way} on taken cells`);
    assert.equal(placeOf('plain').row, 8);
  });
}

test('a picked up block follows its own new size and is not put back to the old one', async () => {
  await opened([plain(), other()]);
  await key('plain', 'm');
  await (await cornerHeld('plain', { ...PLAIN, h: 6 }))();
  await act(() => seen.hand!.gripBlur(drawnAt('plain')));
  assert.equal(placeOf('plain').h, 6, 'moving on with tab takes the new size away again');
});

test('a corner pulled on a picked up coloured heading saves nothing taller for visitors', async () => {
  await opened([blankBlock('heading', { id: 'tall', ...TALL, h: 1, title: 'many words', fill: 'accent' }), small()]);
  const { b } = seen.cells.get('tall')!;
  assert.ok(b.h > 1, 'the heading is drawn taller than it is saved');
  await key('tall', 'm');
  await (await cornerHeld('tall', { ...TALL, h: b.h - 1 }))();
  await act(() => seen.hand!.gripBlur(drawnAt('tall')));
  assert.deepEqual([saved('tall').h, desk.past.length], [1, 0]);
});

for (const [way, drop] of [
  ['with m', () => seen.hand!.keyDown({ key: 'm', target: 1, currentTarget: 1, preventDefault: nothing, stopPropagation: nothing }, drawnAt('plain'), true)],
  ['by moving on with tab', () => seen.hand!.gripBlur(drawnAt('plain'))]
] as const)
  test(`a block dropped ${way} the moment a page is put back does not land on another one`, async () => {
    await opened([plain({ ...PLAIN, row: 8 }), other({ ...PLAIN })]);
    await key('plain', 'm');
    for (let i = 0; i < 3; i++) await key('plain', 'ArrowUp');
    await act(() => {
      desk.latest.current = [plain({ ...PLAIN, row: 8 }), other({ ...PLAIN, h: 6 })];
      desk.finish();
      drop();
    });
    apart(`after a drop ${way} on a page just put back`);
  });

test('a picked up block that a late page puts elsewhere stays there', async () => {
  await opened([plain(), other()]);
  await key('plain', 'm');
  desk.latest.current = [plain({ ...PLAIN, row: 8, h: 5 }), other()];
  await act(() => desk.finish());
  await act(() => seen.hand!.gripBlur(drawnAt('plain')));
  assert.deepEqual([placeOf('plain').row, placeOf('plain').h, desk.past.length], [8, 5, 0], 'moving on with tab takes the late page back');
});

test('a place that another block left is free for the picked up block', async () => {
  await opened([plain({ ...PLAIN, row: 8 }), other({ ...PLAIN, h: 6 })]);
  await key('plain', 'm');
  for (let i = 0; i < 3; i++) await key('plain', 'ArrowUp');
  await (await cornerHeld('other', PLAIN))();
  assert.equal(seen.footBad, false, 'the free place is still shown red');
  await key('plain', 'm');
  assert.equal(placeOf('plain').row, 5);
});

test('a block added with the keyboard while another one is carried ends the carrying', async () => {
  await opened([plain(), other()]);
  await pressedCell([10, 7]);
  const { x, y } = middle('other');
  const at = mouse(x, y + 6 * pitch());
  await held('other');
  await act(() => tell('pointermove', mouse(x, y + 3 * pitch())));
  await act(() => tell('pointermove', at));
  await act(() => seen.pick!('text'));
  await act(() => tell('pointerup', at));
  assert.equal(desk.latest.current.length, 3, 'the new block is added');
  apart('after a block added under a carried one');
  assert.deepEqual(placeOf('other'), OTHER, 'the carried block goes back to its place');
});

test('a finger that lifts a block drops the one picked up with the keyboard, as a mouse does', async () => {
  await opened([plain(), other()]);
  await key('plain', 'm');
  await key('plain', 'ArrowDown');
  const { x, y } = middle('other');
  const at = mouse(x, y + 6 * pitch());
  await held('other');
  await act(() => tell('pointermove', mouse(x, y + 3 * pitch())));
  await act(() => tell('pointermove', at));
  await act(() => tell('pointerup', at));
  assert.deepEqual([placeOf('plain').row, placeOf('other').row], [2, 7], 'one of the two moved blocks jumps back');
});

test('a page put back late while a block is carried ends the carrying', async () => {
  await opened([plain(), other()]);
  const { x, y } = middle('other');
  const at = mouse(x, y + 6 * pitch());
  await held('other');
  await act(() => tell('pointermove', mouse(x, y + 3 * pitch())));
  await act(() => tell('pointermove', at));
  desk.latest.current = [plain({ ...PLAIN, col: 8, row: 7, w: 8 }), other()];
  await act(() => desk.finish());
  await act(() => tell('pointerup', at));
  apart('after a page put back under a carried block');
  assert.deepEqual(placeOf('other'), OTHER);
});

test('a picture that lands while a block is carried leaves it in the hand', async () => {
  await opened([blankBlock('image', { id: 'plain', ...PLAIN }), other()]);
  const { x, y } = middle('other');
  const at = mouse(x, y + 6 * pitch());
  await held('other');
  await act(() => tell('pointermove', mouse(x, y + 3 * pitch())));
  await act(() => tell('pointermove', at));
  await act(() => seen.hand!.patch('plain', { file: 5 }));
  await act(() => tell('pointerup', at));
  assert.deepEqual([saved('plain').file, placeOf('other').row], [5, 7], 'the picture is there and the block is dropped where it was carried');
});

for (const [what, change] of [
  ['a move', () => key('other', 'ArrowDown', { altKey: true })],
  ['new words', () => act(() => seen.hand!.patch('other', { md: 'three' }))]
] as const)
  test(`undo of ${what} while a corner is held ends the sizing`, async () => {
    await opened([plain(), other()]);
    await change();
    const release = await cornerHeld('plain', { ...PLAIN, w: 4, h: 5 });
    await act(() => tell('keydown', { key: 'z', ctrlKey: true }));
    await release();
    assert.deepEqual([placeOf('plain'), placeOf('other'), saved('other').md], [PLAIN, OTHER, 'two'], 'the page is as it was opened, and the held block keeps its size');
  });

test('a block put back in the same place by mouse makes no undo step and no save', async () => {
  await opened([plain(), other()]);
  const { x, y } = middle('other');
  await held('other');
  await act(() => tell('pointermove', mouse(x, y + 3 * pitch())));
  await act(() => tell('pointermove', mouse(x, y)));
  await act(() => tell('pointerup', mouse(x, y)));
  assert.deepEqual([desk.past.length, desk.changed], [0, false], 'undo and publish are lit after nothing changed');
});

const undone = () => act(() => tell('keydown', { key: 'z', ctrlKey: true }));
const redone = () => act(() => tell('keydown', { key: 'z', ctrlKey: true, shiftKey: true }));
const gridPressed = (preset: GridPreset) => act(() => seen.grid!(preset));

for (const preset of ['small', 'large'] as const)
  test(`the ${preset} grid saves the same page from every window, and cuts no words in any`, async () => {
    const bodies = [];
    for (const wide of [NARROW, ROOMY, PHONE]) {
      sent = [];
      await opened([tall(), small()], wide);
      const was = desk.latest.current;
      await gridPressed(preset);
      wholeWords(`at ${wide} px, after the ${preset} grid`);
      const tallest = drawnAt('tall').h;
      assert.equal(tallest, Math.max(saved('tall').h, rowsNeeded(saved('tall'))), 'the box is taller than its words need');
      await until(() => sent.length > 0, 'the grid size is saved');
      bodies.push(sent.at(-1)!.blocks.map(({ id, col, row, w, h }) => [id, col, row, w, h].join(' ')).join(', '));
      await undone();
      assert.deepEqual(desk.latest.current, was, 'one undo does not give back the page');
      wholeWords(`at ${wide} px, after an undo`);
      await redone();
      assert.equal(drawnAt('tall').h, tallest);
      wholeWords(`at ${wide} px, after a redo`);
      assert.equal(desk.past.length, 1);
      cleanups.splice(0).forEach((run) => run());
      await settle();
    }
    assert.equal(new Set(bodies).size, 1, `visitors get another page from another window: ${bodies.join(' / ')}`);
  });

test('twenty grid sizes in a row end with the page they began with', async () => {
  await opened([tall({ ...TALL, h: 4 }), small({ ...SMALL, row: 13 })]);
  const was = desk.latest.current;
  for (let i = 0; i < 20; i++) {
    await gridPressed((['small', 'large', 'normal'] as const)[i % 3]!);
    wholeWords(`after grid size ${i + 1}`);
  }
  await gridPressed('normal');
  assert.deepEqual(desk.latest.current, was, 'the page grew on the way');
  const steps = desk.past.length;
  await gridPressed('normal');
  assert.equal(desk.past.length, steps, 'the size already set is an edit');
});

test('a coloured heading keeps its saved height through the small grid and back', async () => {
  await opened([blankBlock('heading', { id: 'tall', ...TALL, h: 2, fill: 'accent', title: 'many words' }), small()]);
  await gridPressed('small');
  wholeWords('after the small grid');
  await gridPressed('normal');
  wholeWords('after the normal grid');
  assert.equal(saved('tall').h, 2, 'visitors get empty colour under the heading');
});

test('a grid size picked in the settings is measured again when they close', async () => {
  await opened([tall(), small()], NARROW);
  const before = drawnAt('tall').h;
  locked = true;
  await widened(ROOMY);
  assert.equal(drawnAt('tall').h, before, 'the boxes move behind the open settings');
  await gridPressed('large');
  locked = false;
  await widened(NARROW);
  wholeWords('after the settings close');
  await until(() => sent.length > 0, 'the grid size is saved');
  assert.deepEqual([sent.length, sent[0]!.blocks.map((b) => b.h).join()], [1, '6,4']);
});

for (const [what, look] of [
  ['a panel', { kind: 'panel' }],
  ['a days block', { kind: 'schedule' }],
  ['a colour', { fill: 'accent' }],
  ['a picture', { fill: 'image' }]
] as const)
  test(`the box grows for words on ${what}, which hides what does not fit`, async () => {
    await opened([{ ...tall(), ...look }, small()]);
    startsTaller();
    assert.equal(gridNode!.dataset.fitting, undefined, 'words spill out of their boxes after the measuring');
    untouched();
  });

test('every font that arrives late is measured, not only the first', async () => {
  await opened([tall(), small()]);
  await fontArrives();
  manyPx = WORDS_PX * 1.5;
  await fontArrives();
  wholeWords('after the second font');
  untouched();
});

test('larger text picked in another tab behind the settings cuts no words when they close', async () => {
  await opened([tall(), small()]);
  startsTaller();
  locked = true;
  manyPx = WORDS_PX * 1.5;
  await act(() => setTextSize(125));
  locked = false;
  await widened(NARROW);
  wholeWords('after the settings close');
  untouched();
});
