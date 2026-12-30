import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { AboutBlock } from '../src/infra/about-blocks.ts';
import { gapFor } from '../src/infra/about-blocks.ts';
import type { CellHandlers } from '../src/shared-components/about/EditorCell.tsx';
import type { DeskWatch } from '../src/infra/about-desk.ts';
import { pass, startClock } from './clock.ts';

const BAR = 'import { createElement } from "react"; const bar = ({ editing, pending, onEdit, startRef, endRef, noteRef }) => { Object.assign(globalThis.seen, { edit: onEdit, pending }); return editing ? [createElement("div", { key: 1, ref: startRef }), createElement("div", { key: 2, ref: endRef }), createElement("div", { key: 3, ref: noteRef })] : null };';
const STUBS: Record<string, string> = {
  'profile/PhoneProfile.tsx': 'export const PhoneProfileLoading = () => null; export const ProfileEmpty = () => null; export const PhoneProfile = ({ children }) => children;',
  'profile/PhoneProfileBar.tsx': `${BAR} export const PhoneProfileBar = bar;`,
  'profile/ProfileHeader.tsx': `${BAR} export const ProfileHeader = bar;`,
  'shared-components/PageFrame.tsx': 'import { createElement, Fragment } from "react"; export const PageFrame = ({ phoneBar, deskBar, children }) => createElement(Fragment, null, globalThis.seen.phone ? phoneBar : deskBar, children);',
  'about/PageView.tsx': 'export const PageView = ({ blocks }) => { globalThis.seen.page = blocks.map((b) => b.id).join(); return null };',
  'about/PresetParts.tsx': 'export const splitSide = (name) => name; export const SplitPublish = ({ children }) => { globalThis.seen.button = children.props; return null };',
  'about/AboutPreview.tsx': 'export const AboutPreview = () => null;',
  'about/AboutSettings.tsx': 'export const AboutSettings = ({ onDensity }) => { Object.assign(globalThis.seen, { grid: onDensity }); return null };',
  'about/EditorCell.tsx': 'export const EditorCell = ({ b, h }) => { Object.assign(globalThis.seen, { size: h.patch, cell: h }); globalThis.seen.drawn.push(`${b.id} ${b.h}`); return null };',
  'shared-components/NoticeDialog.tsx': 'export const NoticeDialog = () => null; export const TextNotice = ({ text }) => { globalThis.seen.notice = text; return null };',
  'shared-components/Tooltip.tsx': 'export const TIP_CARD = ""; export const TIP_EDGE = 4; export const TIP_GAP = 8; export const Tooltip = ({ content, children }) => { if (typeof content === "string" && content.startsWith("not published")) globalThis.seen.notice = content; return children };',
  'shared-components/MenuButton.tsx': 'export const MenuButton = () => null;'
};

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('/shared-components/About')) return next(`${specifier}.tsx`, context);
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

const START = Date.now();
startClock();
mock.method(performance, 'now', () => Date.now() - START + 1_000);

type Button = { disabled: boolean; 'aria-busy': boolean; onClick: (e: unknown) => void };
const nothing = () => undefined;
const seen = { phone: true, page: '', notice: '', pending: false, edit: () => undefined as void, button: null as Button | null, drawn: [] as string[], cell: null as CellHandlers | null, grid: nothing as (to: 'small' | 'normal' | 'large') => void, size: nothing as (id: string, part: Partial<AboutBlock>) => void };
const turns = new Set<() => void>();
const disk = new Map<string, string>();
class Watcher {
  observe = nothing;
  unobserve = nothing;
  disconnect = nothing;
}
class Box {}
const WORDS = 200;
let centered = false;
const GRID = 563;
const boxOf = (id: string) => ({
  style: { height: '' },
  get clientHeight() {
    const h = Number(seen.drawn.findLast((line) => line.startsWith(`${id} `))?.split(' ')[1]);
    return parseFloat(this.style.height) || (h * (GRID + gapFor(16))) / 16 - gapFor(16);
  },
  get scrollHeight() {
    const over = WORDS - this.clientHeight;
    return this.clientHeight + (over <= 0 ? 0 : centered ? over / 2 : over);
  }
});
const boxes: Record<string, ReturnType<typeof boxOf>> = { one: boxOf('one'), two: boxOf('two') };
const cell = { scrollIntoView: () => undefined };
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
    ...Object.fromEntries(['focus', 'scrollTo', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing])),
    querySelector: (what: string) => (what.endsWith('[data-fit]') ? boxes[what.split('"')[1]!] : what.startsWith('[data-block=') && !what.includes('>') ? cell : null),
    querySelectorAll: () => [],
    contains: () => false,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: GRID, height: 0 })
  });
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null,
  createElement: (name: string) => nodeOf(name),
  createElementNS: (_: string, name: string) => nodeOf(name),
  createTextNode: () => ({ nodeType: 3, ownerDocument: page }),
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  visibilityState: 'visible',
  fonts: []
};
Object.assign(page, { documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: nodeOf('body') });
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
  getComputedStyle: () => ({ overflowY: '' }),
  HTMLIFrameElement: class {},
  HTMLElement: Box,
  Element: Box,
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: (query: string) => ({
    get matches() {
      return query.includes('767.98') && seen.phone;
    },
    addEventListener: (_: string, run: () => void) => void turns.add(run),
    removeEventListener: (_: string, run: () => void) => void turns.delete(run)
  }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  scrollY: 0,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});

type Doc = { cols: number; blocks: AboutBlock[] };
const block = (id: string, row: number) =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md: id, file: 0, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, 1 + i * 6)) });
let live = doc('one', 'two');
let draft: Doc | null = null;
let sent: string[] = [];
let stamp: string | null = null;
let line: (() => void)[] | null = null;
const says = (body: unknown, status = 200) => Response.json(body, { status });
const pageOf = (d: Doc) => ({ ...d, avatar: null, joined: null, followers: 1, socials: { layout: 'row', size: 'medium', links: [] } });
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/');
  const method = init?.method ?? 'GET';
  if (pathname === '/api/me') return says({ id: 'id-ann', name: 'ann' });
  if (pathname.endsWith('/presets')) return says({ slots: [null, null, null] });
  if (method !== 'GET') sent.push(pathname);
  if (method === 'PUT') {
    const { cols, blocks, stamp: by } = JSON.parse(String(init?.body)) as Doc & { stamp: string };
    draft = { cols, blocks };
    if (stamp) stamp = by;
  }
  const drafted = method === 'PUT' || pathname.endsWith('/draft');
  const answer = drafted ? { ...pageOf(draft ?? live), changed: draft !== null, ...(stamp ? { version: stamp, owner: 'id-ann' } : {}) } : pageOf(live);
  const waiting = line;
  if (waiting && pathname.includes('/about-blocks')) await new Promise<void>((go) => waiting.push(go));
  if (drafted || pathname.endsWith('/about-blocks')) return says(answer);
  if (pathname.startsWith('/api/users/')) return says({ name: 'ann', followers: 1, presence: 'offline', verified: true, avatar: null, following: false });
  return says({});
}) as typeof fetch;

const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, Route, Routes } = await import('react-router-dom');
const { loadMe, meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { store } = await import('../src/infra/store.ts');
const { AboutDesk, heldDesk, SAVE_WAIT_MS } = await import('../src/infra/about-desk.ts');
const { forgetHeld, heldDraft, heldPage, holdLive, OTHERS_MAX, readPage } = await import('../src/infra/about-held.ts');
const { ProfilePage } = await import('../src/app/profile/ProfilePage.tsx');
const { EditorPart } = await import('../src/shared-components/about/editor-part.ts');
await Promise.all([loadMe(), EditorPart.load()]);

let desk: InstanceType<typeof AboutDesk>;
let watch: DeskWatch | null = null;
AboutDesk.prototype.open = new Proxy(AboutDesk.prototype.open, {
  apply: (open, on: typeof desk, args: Parameters<typeof open>) => {
    desk = on;
    watch = args[0];
    return open.apply(on, args);
  }
});

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((done) => setImmediate(done));
};
const until = async (ready: () => boolean, what: string) => {
  for (let waited = 0; !ready() && waited < 1_000; waited++) await pass(10);
  assert.ok(ready(), `never: ${what}`);
};
const shown = (phone: boolean) => {
  seen.phone = phone;
  const root = createRoot(nodeOf('div') as unknown as Element);
  const route = createElement(Route, { path: '/profile/:name', element: createElement(ProfilePage) });
  flushSync(() => root.render(createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/profile/ann'] }, createElement(Routes, null, route)))));
  cleanups.push(() => flushSync(() => root.unmount()));
};
const opened = async (phone: boolean) => {
  shown(phone);
  await until(() => seen.page === 'one,two', 'the page shows');
  seen.edit();
  await until(() => seen.button !== null, 'the editor opens');
  await settle();
};
const rested = () => pass(SAVE_WAIT_MS + 200);
const kept = () => [...disk.keys()].filter((key) => key.startsWith('about-kept:id-ann'));
const heights = () => desk.latest.current.map((b) => b.h).join();
const cleanups: (() => void)[] = [];

beforeEach(() => {
  live = doc('one', 'two');
  draft = null;
  sent = [];
  stamp = null;
  line = null;
  forgetHeld();
  disk.clear();
  Object.assign(seen, { page: '', notice: '', pending: false, button: null, drawn: [] });
  centered = false;
  store.set(meAtom, 'ann');
  store.set(myIdAtom, 'id-ann');
});
afterEach(async () => {
  cleanups.splice(0).forEach((run) => run());
  await settle();
});
after(() => {
  mock.timers.reset();
  setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref();
});

for (const [where, phone] of [
  ['a computer', false],
  ['a phone', true]
] as const) {
  test(`on ${where}, words that do not fit make no edit and no save when nobody touches anything`, async () => {
    await opened(phone);
    await rested();
    assert.deepEqual([heights(), desk.past.length, desk.changed, sent, kept()], ['2,2', 0, false, [], []]);
  });

  test(`on ${where}, an undo brings back the page and nothing edits it again`, async () => {
    await opened(phone);
    desk.remember(true);
    flushSync(() => desk.edit(desk.latest.current.map((b) => (b.id === 'two' ? { ...b, row: 9 } : b)), 16, true));
    await rested();
    assert.deepEqual([sent.length, heights()], [1, '2,2']);
    const back = desk.step('undo')!;
    flushSync(() => desk.edit(back.blocks, back.cols, true));
    await rested();
    assert.deepEqual([sent.length, heights(), desk.past.length], [2, '2,2', 0]);
  });
}

test('the block a person changes is saved taller in the same step, the other one is not', async () => {
  await opened(false);
  flushSync(() => watch!.place('two', { file: 3 }));
  await settle();
  const [one, two] = desk.latest.current;
  assert.equal(one!.h, 2);
  assert.ok(two!.h > 2);
  assert.equal(desk.past.length, 1);
  await rested();
  assert.equal(sent.length, 1);
  assert.deepEqual(draft?.blocks.map((b) => b.h), [2, two!.h]);
});

test('words centered in their box are drawn as tall as words that start at the top', async () => {
  await opened(false);
  const top = seen.drawn.at(-1);
  cleanups.splice(0).forEach((run) => run());
  await settle();
  Object.assign(seen, { page: '', button: null, drawn: [] });
  centered = true;
  await opened(false);
  assert.match(top!, /^two (?!2$)/);
  assert.equal(seen.drawn.at(-1), top);
});

test('a box drawn taller that is made too small is drawn at that size before it grows back', async () => {
  await opened(false);
  const full = seen.drawn.at(-1)!;
  seen.drawn = [];
  flushSync(() => seen.size('two', { col: 1, row: 7, w: 4, h: 3 }));
  await settle();
  const two = seen.drawn.filter((line) => line.startsWith('two'));
  assert.deepEqual([two[0], two.at(-1)], ['two 3', full]);
  assert.equal(`two ${desk.latest.current[1]!.h}`, full);
  assert.equal(desk.past.length, 1);
});

test('a grid size change saves the sizes of the page, and draws the boxes as tall as their words here', async () => {
  await opened(false);
  const drawn = () => ['one', 'two'].map((id) => Number(seen.drawn.findLast((line) => line.startsWith(`${id} `))!.split(' ')[1]));
  const [before, own] = [drawn(), desk.latest.current.map((b) => b.h)];
  assert.ok(before.every((h, i) => h > own[i]!));
  flushSync(() => seen.grid('large'));
  await settle();
  const twice = own.map((h) => h * 2).join();
  assert.equal(heights(), twice, 'the heights of this window are written into the page');
  assert.ok(drawn().every((h, i) => h > own[i]! * 2), 'words are cut here after a grid size change');
  assert.equal(desk.past.length, 1);
  await rested();
  assert.deepEqual([sent.length, draft?.cols, draft?.blocks.map((b) => b.h).join()], [1, 32, twice]);
});

const pressed = (key: string) => {
  const at = {};
  const e = { key, target: at, currentTarget: at, preventDefault: nothing, stopPropagation: nothing } as unknown as Parameters<CellHandlers['keyDown']>[0];
  flushSync(() => seen.cell!.keyDown(e, desk.latest.current[1]!, true));
};

test('a block picked up and dropped in place makes no undo step, no edit and no save', async () => {
  await opened(false);
  pressed('m');
  pressed('Enter');
  await rested();
  assert.deepEqual([desk.past.length, desk.changed, sent, kept()], [0, false, [], []]);
  pressed('m');
  pressed('ArrowDown');
  pressed('Enter');
  await rested();
  assert.deepEqual([desk.past.length, desk.latest.current[1]!.row, sent.length], [1, 8, 1]);
});

test('Escape puts a picked up block down where it was', async () => {
  await opened(false);
  pressed('m');
  pressed('ArrowDown');
  pressed('Escape');
  await rested();
  assert.deepEqual([desk.past.length, desk.latest.current[1]!.row, sent], [0, 7, []]);
  pressed('m');
  pressed('Enter');
  await settle();
  assert.deepEqual([desk.past.length, desk.latest.current[1]!.row], [0, 7]);
});

const hold = () => (line = [] as (() => void)[]);
const release = async (held: (() => void)[]) => {
  line = null;
  held.splice(0).forEach((go) => go());
  await settle();
};
const ids = () => desk.latest.current.map((b) => b.id).join();
const known = async (phone: boolean) => {
  stamp = 'v1';
  shown(phone);
  await until(() => seen.page === 'one,two' && heldDraft('ann') !== null, 'the page and its draft are held');
};
const left = async () => {
  cleanups.splice(0).forEach((run) => run());
  await settle();
  Object.assign(seen, { page: '', button: null });
};

for (const [where, phone] of [
  ['a computer', false],
  ['a phone', true]
] as const) {
  test(`on ${where}, a page seen before shows and opens for editing before any answer`, async () => {
    await known(phone);
    await left();
    const held = hold();
    shown(phone);
    assert.equal(seen.page, 'one,two');
    flushSync(() => seen.edit());
    assert.ok(seen.button, 'the editor is there in the same turn');
    assert.equal(ids(), 'one,two');
    await release(held);
    assert.deepEqual([ids(), sent, kept()], ['one,two', [], []]);
  });
}

test('an editor opened on an old page takes the newer one while nothing is changed', async () => {
  await known(false);
  draft = doc('one', 'two', 'three');
  stamp = 'v2';
  const held = hold();
  flushSync(() => seen.edit());
  assert.equal(ids(), 'one,two');
  await release(held);
  await until(() => ids() === 'one,two,three', 'the newer draft is on the grid');
  await rested();
  assert.deepEqual([desk.past.length, desk.changed, sent], [0, true, []]);
});

test('an editor opened on an old page keeps what was changed before the answer', async () => {
  await known(false);
  draft = doc('one', 'two', 'three');
  stamp = 'v2';
  const held = hold();
  flushSync(() => seen.edit());
  const first = desk;
  desk.remember(true);
  flushSync(() => desk.edit([{ ...desk.latest.current[0]!, md: 'mine' }], 16, false));
  await release(held);
  assert.equal(desk, first);
  assert.deepEqual(desk.latest.current.map((b) => (b as { md?: string }).md), ['mine']);
});

test('an edit drops the held draft and its save holds the new one', async () => {
  await known(false);
  flushSync(() => seen.edit());
  desk.remember(true);
  flushSync(() => desk.edit(desk.latest.current.map((b) => ({ ...b, md: 'new' })), 16, false));
  assert.equal(heldDraft('ann'), null);
  await rested();
  assert.deepEqual(heldDraft('ann')?.blocks.map((b) => (b as { md?: string }).md), ['new', 'new']);
  assert.equal(heldDraft('ann')?.changed, true);
});

test('an edit kept on this device is never passed over for the held page', async () => {
  await known(false);
  assert.ok(heldDesk('ann'));
  flushSync(() => seen.edit());
  desk.remember(true);
  flushSync(() => desk.edit([desk.latest.current[0]!], 16, false));
  assert.equal(heldDesk('ann'), null);
});

test('another account sees nothing of what was held', async () => {
  await known(false);
  await left();
  assert.ok(heldPage('ann') && heldDraft('ann'));
  store.set(meAtom, 'bob');
  assert.deepEqual([heldPage('ann'), heldDraft('ann'), heldDesk('ann')], [null, null, null]);
});

test('a page asked for before a publish does not cover the published one', async () => {
  const held = hold();
  const asked = readPage('ann');
  await settle();
  holdLive('ann', { ...pageOf(doc('new')), changed: false, version: 'v9' } as never);
  await release(held);
  assert.deepEqual((await asked).blocks.map((b) => b.id), ['new']);
  assert.deepEqual([heldPage('ann')?.blocks.length, heldPage('ann')?.version], [1, undefined]);
});

test('only the last pages of other people are held, and yours stays', async () => {
  await readPage('ann');
  for (let i = 0; i <= OTHERS_MAX + 2; i++) {
    await readPage(`p${i}`);
    await pass(2);
  }
  assert.ok(heldPage('ann'));
  assert.equal(heldPage('p0'), null);
  assert.equal(Array.from({ length: OTHERS_MAX + 3 }, (_, i) => heldPage(`p${i}`)).filter(Boolean).length, OTHERS_MAX);
});
