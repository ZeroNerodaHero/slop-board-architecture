import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { AboutBlock } from '../src/infra/about-blocks.ts';

const BAR = 'import { createElement } from "react"; const bar = ({ editing, pending, onEdit, startRef, endRef, noteRef }) => { Object.assign(globalThis.seen, { edit: onEdit, pending }); return editing ? [createElement("div", { key: 1, ref: startRef }), createElement("div", { key: 2, ref: endRef }), createElement("div", { key: 3, ref: noteRef })] : null };';
const STUBS: Record<string, string> = {
  'profile/PhoneProfile.tsx': 'export const PhoneProfileLoading = () => null; export const ProfileEmpty = () => null; export const PhoneProfile = ({ children }) => children;',
  'profile/PhoneProfileBar.tsx': `${BAR} export const PhoneProfileBar = bar;`,
  'profile/ProfileHeader.tsx': `${BAR} export const ProfileHeader = bar;`,
  'shared-components/PageFrame.tsx': 'import { createElement, Fragment } from "react"; export const PageFrame = ({ phoneBar, deskBar, children }) => createElement(Fragment, null, globalThis.seen.phone ? phoneBar : deskBar, children);',
  'about/PageView.tsx': 'export const PageView = ({ blocks }) => { globalThis.seen.page = blocks.map((b) => b.id).join(); return null };',
  'about/PresetParts.tsx': 'export const splitSide = (name) => name; export const SplitPublish = ({ children }) => { globalThis.seen.button = children.props; return null };',
  'about/AboutPreview.tsx': 'export const AboutPreview = () => null;',
  'about/AboutSettings.tsx': 'export const AboutSettings = () => null;',
  'about/EditorCell.tsx': 'export const EditorCell = () => null;',
  'shared-components/NoticeDialog.tsx': 'export const NoticeDialog = () => null; export const TextNotice = ({ text }) => { globalThis.seen.notice = text; return null };',
  'shared-components/Tooltip.tsx': 'export const Tooltip = ({ content, children }) => { if (typeof content === "string" && content.startsWith("not published")) globalThis.seen.notice = content; return children };',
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

type Button = { disabled: boolean; 'aria-busy': boolean; onClick: (e: unknown) => void };
const seen = { phone: true, page: '', notice: '', pending: false, edit: () => undefined as void, button: null as Button | null };
const nothing = () => undefined;
const turns = new Set<() => void>();
const disk = new Map<string, string>();
class Watcher {
  observe = nothing;
  unobserve = nothing;
  disconnect = nothing;
}
class Box {}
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
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 })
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
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, 1 + i * 2)) });
let live = doc('old');
let draft: Doc | null = null;
let saves: (() => void)[] | null = null;
let publishes: ((works: boolean) => void)[] = [];
const says = (body: unknown, status = 200) => Response.json(body, { status });
const pageOf = (d: Doc) => ({ ...d, avatar: null, joined: null, followers: 1, socials: { layout: 'row', size: 'medium', links: [] } });
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/');
  const method = init?.method ?? 'GET';
  if (pathname === '/api/me') return says({ id: 'id-ann', name: 'ann' });
  if (pathname.endsWith('/presets')) return says({ slots: [null, null, null] });
  if (pathname.endsWith('/publish')) {
    const sent = JSON.parse(String(init?.body)) as Doc;
    if (!(await new Promise<boolean>((answer) => publishes.push(answer)))) return says({ error: 'down' }, 500);
    live = sent;
    draft = null;
    return says({ ...pageOf(live), changed: false });
  }
  if (method === 'PUT' && saves) await new Promise<void>((go) => saves?.push(go));
  if (method === 'PUT') draft = JSON.parse(String(init?.body)) as Doc;
  if (method === 'PUT' || pathname.endsWith('/draft')) return says({ ...pageOf(draft ?? live), changed: draft !== null });
  if (pathname.endsWith('/about-blocks')) return says(pageOf(live));
  if (pathname.startsWith('/api/users/')) return says({ name: 'ann', followers: 1, presence: 'offline', verified: true, avatar: null, following: false });
  return says({});
}) as typeof fetch;

const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, Route, Routes } = await import('react-router-dom');
const { meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { store } = await import('../src/infra/store.ts');
const { AboutDesk } = await import('../src/infra/about-desk.ts');
const { ProfilePage } = await import('../src/app/profile/ProfilePage.tsx');
await import('../src/shared-components/about/AboutEditor.tsx');

let desk: InstanceType<typeof AboutDesk>;
AboutDesk.prototype.open = new Proxy(AboutDesk.prototype.open, {
  apply: (open, on: typeof desk, args: Parameters<typeof open>) => {
    desk = on;
    return open.apply(on, args);
  }
});

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((done) => setImmediate(done));
};
const until = async (ready: () => boolean, what: string) => {
  for (const end = Date.now() + 10_000; !ready() && Date.now() < end; ) await new Promise((done) => setImmediate(done));
  assert.ok(ready(), `never: ${what}`);
};
const turn = async () => {
  seen.phone = !seen.phone;
  seen.button = null;
  flushSync(() => [...turns].forEach((run) => run()));
  await settle();
};
const becomes = (busy: boolean) => until(() => seen.button?.disabled === busy && seen.button['aria-busy'] === busy, busy ? 'publish is busy' : 'the button is free');
const shows = (id: string) => until(() => seen.page === id, `the page shows ${id}`);
const press = () => seen.button!.onClick({ detail: 0 });
const edit = async () => {
  seen.button = null;
  seen.edit();
  await becomes(false);
};
const publishing = async (phone: boolean) => {
  seen.phone = phone;
  draft = doc('new');
  const root = createRoot(nodeOf('div') as unknown as Element);
  const route = createElement(Route, { path: '/profile/:name', element: createElement(ProfilePage) });
  flushSync(() => root.render(createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/profile/ann'] }, createElement(Routes, null, route)))));
  cleanups.push(() => flushSync(() => root.unmount()));
  await shows('old');
  await edit();
  press();
  await until(() => publishes.length === 1, 'publish goes out');
  await becomes(true);
};
const answer = async (works: boolean) => {
  publishes.shift()!(works);
  await settle();
};
const cleanups: (() => void)[] = [];

beforeEach(() => {
  live = doc('old');
  draft = null;
  publishes = [];
  saves = null;
  disk.clear();
  Object.assign(seen, { page: '', notice: '', pending: false, button: null });
  store.set(meAtom, 'ann');
  store.set(myIdAtom, 'id-ann');
});
afterEach(async () => {
  cleanups.splice(0).forEach((run) => run());
  publishes.splice(0).forEach((done) => done(false));
  saves?.forEach((go) => go());
  saves = null;
  await settle();
});
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref());

for (const [way, phone] of [
  ['phone to desktop', true],
  ['desktop to phone', false]
] as const) {
  test(`${way}: the published page shows when the answer comes after a turn`, async () => {
    await publishing(phone);
    await turn();
    await answer(true);
    await shows('new');
    await turn();
    assert.equal(seen.page, 'new');
  });

  test(`${way}: publish stays busy after a turn and goes out once`, async () => {
    await publishing(phone);
    await turn();
    await becomes(true);
    press();
    await settle();
    assert.equal(publishes.length, 1);
    await turn();
    await becomes(true);
  });

  test(`${way}: a publish that fails after a turn says so and can be tried again`, async () => {
    await publishing(phone);
    await turn();
    await answer(false);
    await until(() => seen.notice.startsWith('not published: '), 'the failure is said');
    await becomes(false);
    press();
    await until(() => publishes.length === 1, 'publish goes out again');
    await answer(true);
    await shows('new');
  });

  test(`${way}: the next edit after a turned publish starts from the live page`, async () => {
    await publishing(phone);
    await turn();
    await answer(true);
    await shows('new');
    await edit();
    press();
    await settle();
    assert.equal(publishes.length, 0);
    assert.equal(seen.page, 'new');
  });

  for (const turned of [false, true]) {
    test(`${way}: an edit made while publish runs ${turned ? 'after a turn ' : ''}stays a draft and the profile says so`, async () => {
      await publishing(phone);
      if (turned) await turn();
      desk.remember(true);
      desk.edit(doc('new', 'more').blocks, 16, true);
      await new Promise((done) => setTimeout(done, 5));
      await settle();
      const line: (() => void)[] = [];
      saves = line;
      await answer(true);
      await shows('new');
      assert.equal(seen.pending, true);
      await until(() => line.length === 1, 'the edit is sent');
      assert.equal(seen.pending, true);
      saves = null;
      line[0]!();
      await settle();
      assert.deepEqual([seen.page, seen.pending], ['new', true]);
      assert.deepEqual(draft?.blocks.map((b) => b.id), ['new', 'more']);
      await edit();
      assert.deepEqual(desk.latest.current.map((b) => b.id), ['new', 'more']);
    });
  }

  for (const next of [null, 'bob']) {
    test(`${way}: ${next ? 'another account' : 'nobody'} signed in by the answer sees only the published page`, async () => {
      await publishing(phone);
      await turn();
      flushSync(() => {
        store.set(meAtom, next);
        store.set(myIdAtom, next && 'id-bob');
      });
      await shows('old');
      seen.button = null;
      await answer(true);
      await shows('new');
      assert.equal(seen.button, null);
    });
  }

  test(`${way}: a publish that fails after signing out changes nothing`, async () => {
    await publishing(phone);
    await turn();
    flushSync(() => {
      store.set(meAtom, null);
      store.set(myIdAtom, null);
    });
    await settle();
    seen.button = null;
    await answer(false);
    assert.deepEqual([seen.page, seen.notice, seen.button], ['old', '', null]);
  });
}
