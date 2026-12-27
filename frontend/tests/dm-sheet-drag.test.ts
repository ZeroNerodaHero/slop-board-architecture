import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/ChatList.tsx': 'export const ChatList = () => <ul id="friend-list-incoming" />',
  '/Face.tsx': 'export const Face = () => null',
  '/ComposerSlot.tsx': 'export const ComposerSlot = () => null',
  '/ScrollFades.tsx': 'export const ScrollFades = () => null',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
};

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const written = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1] ?? readFileSync(fileURLToPath(url), 'utf8');
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(written, { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const nothing = () => undefined;
const TALL = 700;
type Props = Record<string, unknown>;

class FakeElement {
  [key: string]: unknown;
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  style: Props = { setProperty: nothing, removeProperty: nothing };
  dataset = {};
  textContent = '';
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  isConnected = true;
  clientHeight = 200;
  clientWidth = 390;
  offsetHeight = 20;
  scrollHeight = 200;
  scrollTop = 0;
  nodeName: string;
  tagName: string;
  ownerDocument: unknown;
  constructor(name: string) {
    this.nodeName = this.tagName = name.toUpperCase();
    this.ownerDocument = page;
  }
  get props() {
    return this[Object.keys(this).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined;
  }
  scrollTo = nothing;
  setAttribute = nothing;
  removeAttribute = nothing;
  addEventListener = nothing;
  removeEventListener = nothing;
  setPointerCapture = nothing;
  focus = nothing;
  matches = () => false;
  contains = (other: unknown) => other === this;
  animate = () => ({ cancel: nothing, finished: Promise.resolve() });
  closest = (what: string): FakeElement | null => (what === `#${this.props?.id}` ? this : what.startsWith('#') ? (this.parentElement?.closest(what) ?? null) : null);
  removeChild = (child: FakeElement) => void this.children.splice(this.children.indexOf(child), 1);
  insertBefore = (child: FakeElement, before: FakeElement | null) => {
    if (this.children.includes(child)) this.removeChild(child);
    child.parentElement = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
  };
  appendChild = (child: FakeElement) => this.insertBefore(child, null);
  all(): FakeElement[] {
    return this.children.flatMap((child) => (child instanceof FakeElement ? [child, ...child.all()] : []));
  }
  querySelectorAll = () => [];
  querySelector = () => null;
  getBoundingClientRect = () => ({ top: 0, bottom: TALL, left: 0, width: 390, height: TALL });
}

const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, querySelectorAll: () => [], activeElement: null };
page.createElement = (name: string) => new FakeElement(name);
page.createElementNS = (_: string, name: string) => new FakeElement(name);
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page });
const watcher = class {
  observe = nothing;
  unobserve = nothing;
  disconnect = nothing;
};
const body = new FakeElement('body');
const popped = new Set<() => void>();
let entries: (Props | null)[] = [null];
let ahead: (Props | null)[] = [];
Object.assign(globalThis, {
  window: globalThis,
  innerWidth: 390,
  innerHeight: 800,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  history: {
    get state() {
      return entries.at(-1);
    },
    pushState(state: Props) {
      ahead = [];
      entries.push(state);
    },
    replaceState: (state: Props) => void entries.splice(-1, 1, state),
    back() {
      ahead.push(entries.pop()!);
      setTimeout(() => popped.forEach((run) => run()), 0);
    },
    forward() {
      if (ahead.length === 0) return;
      entries.push(ahead.pop()!);
      setTimeout(() => popped.forEach((run) => run()), 0);
    }
  },
  HTMLIFrameElement: class {},
  HTMLElement: FakeElement,
  Element: FakeElement,
  MutationObserver: watcher,
  ResizeObserver: watcher,
  matchMedia: (query: string) => ({ matches: query === '(max-width: 767.98px)', addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: (type: string, run: () => void) => void (type === 'popstate' && popped.add(run)),
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: {
    ...page,
    documentElement: Object.assign(new FakeElement('html'), { classList: { toggle: nothing, add: nothing, remove: nothing } }),
    body,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    visibilityState: 'visible'
  }
});
globalThis.fetch = (async () => Response.json({ lines: [] })) as typeof fetch;

const { QueryClientProvider } = await import('@tanstack/react-query');
const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { closeAllDms, openDm, openDmList, selectDm } = await import('../src/infra/atoms/dm-atoms.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');

const bob = { id: 'bob', name: 'bob', avatar: null, verified: false, bio: '', presence: 'offline' as const };
const act = (run: () => void) => flushSync(run);
const rest = (ms: number) => new Promise((next) => setTimeout(next, ms));
const find = (id: string) => body.all().find((node) => node.props?.id === id);
const shows = () => (find('friend-list-incoming') ? 'list' : find('friend-chat') ? 'chat' : 'page');
const until = async (what: string) => {
  for (let i = 0; i < 200 && shows() !== what; i += 1) await rest(10);
  assert.equal(shows(), what);
};

store.set(meAtom, 'ann');
const root = createRoot(new FakeElement('div') as unknown as Element);
act(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(FriendChat))))));
after(() => {
  act(() => root.unmount());
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref();
});

beforeEach(async () => {
  act(closeAllDms);
  await until('page');
  await rest(30);
  act(() => openDm(bob));
  await until('chat');
  await rest(30);
});

function drag(by: number, ms = 1000) {
  const grab = find('friend-chat-grab')!;
  const seen: string[] = [];
  const send = (what: string, clientY: number, timeStamp: number) => {
    act(() => (grab.props![what] as (e: unknown) => void)({ button: 0, pointerId: 1, clientY, timeStamp, target: grab, currentTarget: grab }));
    seen.push(shows());
  };
  send('onPointerDown', 100, 0);
  for (let i = 1; i <= 10; i += 1) send('onPointerMove', 100 + (by * i) / 10, (ms * i) / 10);
  const pulled = find('friend-chat')!.style.transform;
  send('onPointerUp', 100 + by, ms);
  assert.ok(seen.every((one) => one === 'chat'), `the drag showed ${seen}`);
  return pulled;
}
const place = () => find('friend-chat')!.style.transform;

test('a drag past the close point closes the message and never shows the friend requests', async () => {
  assert.equal(drag(TALL * 0.3 + 10), `translateY(${TALL * 0.3 + 10}px)`);
  for (let i = 0; i < 40 && shows() !== 'page'; i += 1) {
    assert.equal(shows(), 'chat');
    await rest(10);
  }
  assert.equal(shows(), 'page');
});

test('a short quick flick down closes the message too', async () => {
  drag(60, 60);
  await until('page');
});

test('a short drag springs back to the full chat', async () => {
  drag(TALL * 0.3 - 10);
  assert.equal(place(), 'translateY(0px)');
  await rest(300);
  assert.equal(shows(), 'chat');
  assert.equal(place(), 'translateY(0px)');
});

test('a tap on the handle closes the message', async () => {
  const grab = find('friend-chat-grab')!;
  for (const what of ['onPointerDown', 'onPointerUp', 'onClick'])
    act(() => (grab.props![what] as (e: unknown) => void)({ button: 0, pointerId: 1, clientY: 100, timeStamp: 0, target: grab, currentTarget: grab }));
  await until('page');
});

test('back closes a message opened from the page', async () => {
  history.back();
  await until('page');
});

test('back from a message picked in the list shows the list', async () => {
  act(openDmList);
  await until('list');
  act(() => selectDm('bob'));
  await until('chat');
  await rest(30);
  history.back();
  await until('list');
});
