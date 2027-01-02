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
  'shared-components/NotificationsBell.tsx': 'export const NotificationsBell = () => null;',
  'shared-components/ConfirmDialog.tsx': 'import { useEffect, useRef } from "react"; export const ConfirmDialog = (props) => { const open = useRef(true); const shut = () => { open.current = false; props.onNo(); }; const yes = async () => { if (!props.waits || (await props.waits(() => open.current))) props.onYes(); }; globalThis.seen.confirm = { error: props.error, onYes: yes, onNo: shut }; useEffect(() => () => { globalThis.seen.confirm = null; shut(); }, []); return null };',
  'about/BlockModal.tsx': 'import { useEffect } from "react"; export const BlockModal = ({ b, onPatch, onDuplicate }) => { globalThis.seen.modal = { id: b.id, onPatch, onDuplicate }; useEffect(() => { globalThis.seen.modals += 1; return () => { globalThis.seen.modal = null; }; }, []); return null };',
  'about/BlockDock.tsx': 'export const BlockDock = () => null;',
  'about/PageView.tsx': 'export const PageView = ({ blocks }) => { globalThis.seen.page = blocks.map((b) => b.id).join(); globalThis.seen.saw.push(globalThis.seen.page); return null };',
  'about/PresetParts.tsx': 'export const splitSide = (name) => name; export const SplitPublish = ({ children, items }) => { globalThis.seen.button = children.props; globalThis.seen.more = items ?? globalThis.seen.more; return null };',
  'about/AboutPreview.tsx': 'export const AboutPreview = () => null;',
  'about/AboutSettings.tsx': 'export const AboutSettings = () => null;',
  'about/EditorCell.tsx': 'export const EditorCell = ({ h, b }) => { globalThis.seen.press = () => h.click({ timeStamp: 1e9 }, b); return null };',
  'shared-components/NoticeDialog.tsx': 'export const NoticeDialog = () => null; export const TextNotice = ({ text }) => { globalThis.seen.notice = text; return null };',
  'shared-components/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ content, children }) => { if (typeof content === "string" && content.startsWith("not published")) globalThis.seen.notice = content; return children };',
  'shared-components/MenuButton.tsx': 'export const MenuButton = ({ items }) => { globalThis.seen.more = items; return null };'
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

type Button = { onPointerDownCapture?: () => void; onKeyDownCapture?: (e: { key: string; repeat: boolean; preventDefault: () => void }) => void; disabled: boolean; 'aria-busy': boolean; onClick: (e: unknown) => void };
type Confirm = { onYes: () => void | Promise<void>; onNo: () => void; error: string };
type Modal = { id: string; onPatch: (part: { md: string }) => void; onDuplicate: () => void };
const seen = { saw: [] as string[], home: null as ((path: string) => void) | null, more: [] as { key: string; onPick: () => void }[], confirm: null as Confirm | null, modal: null as Modal | null, modals: 0, press: () => undefined as void, phone: true, page: '', notice: '', pending: false, edit: () => undefined as void, button: null as Button | null };
const nothing = () => undefined;
const made: Record<string, unknown>[] = [];
let room = 0;
const onBody = new Set<Record<string, unknown>>();
const turns = new Set<() => void>();
const resized = new Set<() => void>();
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
    getBoundingClientRect: () => ({ top: 0, left: 0, width: room, height: 0 })
  });
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null,
  createElement: (name: string) => {
    const node = nodeOf(name);
    made.push(node);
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
Object.assign(page, { documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: Object.assign(nodeOf('body'), { appendChild: (node: Record<string, unknown>) => void onBody.add(node), removeChild: (node: Record<string, unknown>) => void onBody.delete(node) }) });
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
  addEventListener: (what: string, run: () => void) => void (what === 'resize' && resized.add(run)),
  removeEventListener: (_: string, run: () => void) => void resized.delete(run),
  dispatchEvent: nothing,
  scrollY: 0,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});

type Doc = { cols: number; blocks: AboutBlock[] };
const block = (id: string, row: number) =>
  ({ id, kind: 'text', col: 1, row, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md: id, file: 0, bg: 0 }) as unknown as AboutBlock;
const doc = (...ids: string[]): Doc => ({ cols: 16, blocks: ids.map((id, i) => block(id, 1 + i * 2)) });
const idsOf = (d: Doc) => d.blocks.map((b) => b.id).join();
const asked: string[] = [];
let live = doc('old');
let draft: Doc | null = null;
let saves: (() => void)[] | null = null;
let publishes: ((works: boolean) => void)[] = [];
let refusedWith = 500;
let reads: { what: string; go: (works: boolean) => void }[] | null = null;
const says = (body: unknown, status = 200) => Response.json(body, { status });
const pageOf = (d: Doc) => ({ ...d, avatar: null, joined: null, followers: 1, socials: { layout: 'row', size: 'medium', links: [] } });
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/');
  asked.push(pathname);
  const method = init?.method ?? 'GET';
  if (pathname === '/api/me') return says({ id: 'id-ann', name: 'ann' });
  if (pathname.endsWith('/presets')) return says({ slots: [null, null, null] });
  if (pathname.endsWith('/publish')) {
    const sent = JSON.parse(String(init?.body)) as Doc;
    if (!(await new Promise<boolean>((answer) => publishes.push(answer)))) return says({ error: 'down' }, refusedWith);
    live = sent;
    draft = null;
    return says({ ...pageOf(live), changed: false });
  }
  const now = live;
  if (method === 'GET' && reads && /\/about-blocks(\/draft)?$/.test(pathname)) {
    const line = reads;
    if (!(await new Promise<boolean>((go) => line.push({ what: pathname.endsWith('/draft') ? 'draft' : 'page', go })))) return says({ error: 'down' }, 503);
  }
  if (method === 'PUT' && saves) await new Promise<void>((go) => saves?.push(go));
  if (method === 'PUT') draft = JSON.parse(String(init?.body)) as Doc;
  if (method === 'PUT' || pathname.endsWith('/draft')) return says({ ...pageOf(draft ?? live), changed: draft !== null && idsOf(draft) !== idsOf(live) });
  if (pathname.endsWith('/about-blocks')) return says(pageOf(now));
  if (pathname.startsWith('/api/users/')) return says({ name: 'ann', followers: 1, presence: 'offline', verified: true, avatar: null, following: false });
  return says({});
}) as typeof fetch;

const { Provider } = await import('jotai');
const { createElement, useEffect } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, Route, Routes, useNavigate } = await import('react-router-dom');
const { meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { forgetFollowing } = await import('../src/infra/atoms/follow-atoms.ts');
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
const Home = () => {
  const navigate = useNavigate();
  useEffect(() => {
    seen.home = navigate;
    return () => {
      seen.home = null;
    };
  }, [navigate]);
  return null;
};
const leaves = () => until(() => seen.home !== null, 'the page before is there');
const comesBack = async () => {
  await leaves();
  Object.assign(seen, { page: '', saw: [] });
  flushSync(() => seen.home!('/profile/ann'));
};
const profile = () => {
  const root = createRoot(nodeOf('div') as unknown as Element);
  const route = createElement(Route, { path: '/profile/:name', element: createElement(ProfilePage) });
  const home = createElement(Route, { path: '/', element: createElement(Home) });
  flushSync(() => root.render(createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/profile/ann'] }, createElement(Routes, null, route, home)))));
  cleanups.push(() => flushSync(() => root.unmount()));
};
const opening = async (phone: boolean) => {
  seen.phone = phone;
  draft = doc('new');
  profile();
  await shows('old');
  await edit();
};
const publishing = async (phone: boolean) => {
  await opening(phone);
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
  refusedWith = 500;
  saves = null;
  reads = null;
  disk.clear();
  made.length = 0;
  room = 0;
  asked.length = 0;
  Object.assign(seen, { page: '', notice: '', pending: false, button: null, home: null, confirm: null, modal: null, modals: 0 });
  store.set(meAtom, 'ann');
  store.set(myIdAtom, 'id-ann');
});
afterEach(async () => {
  cleanups.splice(0).forEach((run) => run());
  refusedWith = 400;
  publishes.splice(0).forEach((done) => done(false));
  saves?.forEach((go) => go());
  saves = null;
  reads?.forEach(({ go }) => go(false));
  reads = null;
  await settle();
});
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref());

for (const phone of [true, false]) {
  const where = phone ? 'phone' : 'desktop';
  const opened = async () => {
    seen.phone = phone;
    profile();
    await shows('old');
    await edit();
  };

  test(`${where}: done shows what another device published meanwhile`, async () => {
    await opened();
    live = doc('elsewhere');
    press();
    if (phone) await comesBack();
    await until(() => seen.page === 'elsewhere', 'the own profile shows the published page after done, it kept the old one');
    assert.equal(publishes.length, 0);
  });

  test(`${where}: done after a discard shows the published page at once`, async () => {
    draft = doc('new');
    await opened();
    live = doc('elsewhere');
    flushSync(() => seen.more.find((item) => item.key === 'discard')!.onPick());
    await seen.confirm!.onYes();
    await new Promise((done) => setTimeout(done, 5));
    await settle();
    assert.equal(desk.changed, false);
    seen.saw = [];
    press();
    if (phone) {
      await leaves();
      assert.deepEqual(seen.saw, [], 'the own profile shows on the way');
      await comesBack();
    }
    await until(() => seen.saw.length > 0, 'the page shows');
    await settle();
    assert.deepEqual([...new Set(seen.saw)], ['elsewhere'], 'the old page flashes after done');
  });

  test(`${where}: a page read before a publish never replaces it`, async () => {
    await publishing(phone);
    const line: NonNullable<typeof reads> = [];
    reads = line;
    flushSync(() => {
      store.set(meAtom, null);
      store.set(myIdAtom, null);
    });
    await until(() => line.some(({ what }) => what === 'page'), 'the page is read again');
    await answer(true);
    await shows('new');
    reads = null;
    line.forEach(({ go }) => go(true));
    await settle();
    assert.equal(seen.page, 'new', 'the profile goes back to the page from before the publish');
  });

  for (const by of ['mouse', 'space']) {
    test(`${where}: a press that began on done publishes nothing when the word turns before it ends, ${by}`, async () => {
      await opened();
      await until(() => desk !== undefined, 'the editor is up');
      const { button } = seen;
      const down = () => (by === 'mouse' ? button!.onPointerDownCapture?.() : button!.onKeyDownCapture?.({ key: ' ', repeat: false, preventDefault: nothing }));
      down();
      flushSync(() => {
        desk.remember(true);
        desk.edit(doc('new').blocks, 16, true);
      });
      assert.equal(desk.changed, true);
      seen.button!.onClick({ detail: by === 'mouse' ? 1 : 0 });
      await new Promise((done) => setTimeout(done, 5));
      await settle();
      assert.deepEqual([publishes.length, desk.finishing, draft && idsOf(draft)], [0, false, 'new']);
      await becomes(false);
      press();
      await until(() => publishes.length === 1, 'a press on publish goes out');
      await answer(true);
      if (phone) await comesBack();
      await shows('new');
    });
  }

  test(`${where}: enter held on done does not go on to publish`, async () => {
    await opened();
    await until(() => desk !== undefined, 'the editor is up');
    let stopped = 0;
    const down = (repeat: boolean) => seen.button!.onKeyDownCapture?.({ key: 'Enter', repeat, preventDefault: () => (stopped += 1) });
    down(false);
    flushSync(() => desk.edit(doc('new').blocks, 16, true));
    down(true);
    assert.equal(stopped, 1);
    down(false);
    down(true);
    assert.equal(stopped, 1);
  });

  test(`${where}: done with nothing published elsewhere draws the page once`, async () => {
    await opened();
    seen.saw = [];
    press();
    if (phone) {
      await leaves();
      await settle();
      assert.deepEqual(seen.saw, []);
      await comesBack();
    }
    await until(() => seen.saw.length > 0, 'the page shows');
    const drawn = seen.saw.length;
    await settle();
    assert.deepEqual([seen.page, seen.saw.length], ['old', drawn]);
  });
}

for (const [way, phone] of [
  ['phone to desktop', true],
  ['desktop to phone', false]
] as const) {
  test(`${way}: the published page shows when the answer comes after a turn`, async () => {
    await publishing(phone);
    await turn();
    await answer(true);
    if (phone) await comesBack();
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
    if (!phone) await comesBack();
    await shows('new');
  });

  test(`${way}: the next edit after a turned publish starts from the live page`, async () => {
    await publishing(phone);
    await turn();
    await answer(true);
    if (phone) await comesBack();
    await shows('new');
    await edit();
    press();
    await settle();
    assert.equal(publishes.length, 0);
    assert.equal(seen.page, 'new');
  });

  for (const turned of [false, true]) {
    test(`${way}: an edit made while publish runs ${turned ? 'after a turn ' : ''}stays a draft in the open editor, and the next press publishes it`, async () => {
      await publishing(phone);
      if (turned) await turn();
      desk.remember(true);
      desk.edit(doc('new', 'more').blocks, 16, true);
      await new Promise((done) => setTimeout(done, 5));
      await settle();
      const line: (() => void)[] = [];
      saves = line;
      seen.page = '';
      await answer(true);
      await until(() => line.length === 1, 'the edit is sent');
      assert.deepEqual([seen.page, idsOf(live), desk.finishing, desk.changed], ['', 'new', false, true]);
      saves = null;
      line[0]!();
      await settle();
      await becomes(false);
      assert.deepEqual([seen.page, idsOf(draft!), idsOf(live), publishes.length], ['', 'new,more', 'new', 0]);
      assert.deepEqual(desk.latest.current.map((b) => b.id), ['new', 'more']);
      press();
      await until(() => publishes.length === 1, 'the next press goes out');
      await answer(true);
      if (phone !== turned) await comesBack();
      await shows('new,more');
      assert.deepEqual([idsOf(live), seen.pending], ['new,more', false]);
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

const answered = async (what: string, works = true) => {
  await until(() => reads?.length === 1, `the ${what} is asked`);
  const [read] = reads!.splice(0);
  assert.equal(read!.what, what);
  if (what === 'page') reads = null;
  read!.go(works);
  await settle();
};
const discarding = async () => {
  await opening(true);
  seen.more.find((item) => item.key === 'discard')!.onPick();
  await until(() => seen.confirm !== null, 'the dialog asks');
  reads = [];
  seen.confirm!.onYes();
};

test('a phone turned there and back within one frame gets its layout again', async () => {
  await opening(true);
  await turn();
  seen.phone = true;
  seen.more = [];
  flushSync(() => [...resized].forEach((run) => run()));
  await settle();
  assert.ok(seen.more.some((item) => item.key === 'preview'), 'the phone keeps the computer layout');
});

for (const when of ['the first read', 'the second read']) {
  test(`a pressed discard goes through when the phone is turned during ${when}`, async () => {
    await discarding();
    if (when === 'the first read') await turn();
    await answered('draft');
    if (when === 'the second read') await turn();
    await answered('page');
    await until(() => draft?.blocks[0]?.id === 'old', 'the published page is saved');
    assert.equal(seen.confirm, null);
    assert.deepEqual(desk.latest.current.map((b) => b.id), ['old']);
    assert.deepEqual(desk.past.at(-1)?.blocks.map((b) => b.id), ['new']);
    assert.equal(desk.past.length, 1);
  });
}

test('a discard that cannot read the page says so after a turn and changes nothing', async () => {
  await discarding();
  await turn();
  await answered('draft');
  await answered('page', false);
  assert.equal(seen.confirm?.error, 'could not load this page');
  assert.deepEqual(draft?.blocks.map((b) => b.id), ['new']);
  assert.deepEqual(desk.latest.current.map((b) => b.id), ['new']);
});

test('keep pressed before a turn still stops the discard', async () => {
  await discarding();
  seen.confirm!.onNo();
  await turn();
  await answered('draft');
  await answered('page');
  assert.equal(seen.confirm, null);
  assert.deepEqual(desk.latest.current.map((b) => b.id), ['new']);
  assert.equal(desk.past.length, 0);
});

for (const phone of [true, false]) {
  test(`an open block stays the same open block when a ${phone ? 'phone' : 'window'} is turned and turned back`, async () => {
    await opening(phone);
    flushSync(() => seen.press());
    await until(() => seen.modal !== null, 'the block opens');
    for (const md of ['abc', 'abcde', 'abcdefgh']) {
      seen.modal!.onPatch({ md });
      await settle();
      await turn();
      assert.equal(seen.modal?.id, 'new');
    }
    assert.equal(seen.modals, 1);
    assert.equal(desk.latest.current[0]!.md, 'abcdefgh');
  });
}

const propsIn = (nodes: Record<string, unknown>[], is: (props: Record<string, unknown>) => boolean) => {
  for (const node of nodes) {
    const key = Object.keys(node).find((name) => name.startsWith('__reactProps$'));
    if (key && is(node[key] as Record<string, unknown>)) return node[key] as Record<string, unknown>;
  }
  return null;
};
const propsOf = (is: (props: Record<string, unknown>) => boolean) => propsIn(made.toReversed(), is) ?? assert.fail('no such element');
const picking = () => propsIn([...onBody], ({ id }) => id === 'about-cell-picker') !== null;
const zoomed = () => propsOf(({ id }) => id === 'about-fit')['data-zoom'] === true;
const onEmptyCell = async () => {
  const { onKeyDown } = propsOf((props) => typeof props['data-cell'] === 'string');
  flushSync(() => (onKeyDown as (e: unknown) => void)({ key: 'Enter', preventDefault: nothing }));
  await settle();
};

test('the zoom of the phone editor is there again after a turn and back', async () => {
  room = 360;
  await opening(true);
  await until(() => propsIn(made, ({ id }) => id === 'about-fit') !== null, 'the phone editor is drawn');
  assert.equal(zoomed(), false);
  flushSync(() => seen.more.find((item) => item.key === 'zoom')!.onPick());
  assert.equal(zoomed(), true);
  await turn();
  await turn();
  assert.equal(zoomed(), true);
});

for (const phone of [true, false]) {
  const from = phone ? 'phone to desktop' : 'desktop to phone';
  test(`${from}: the cell picker closes with the turn and stays closed`, async () => {
    await opening(phone);
    await onEmptyCell();
    assert.equal(picking(), true);
    await turn();
    assert.equal(picking(), false);
    await turn();
    assert.equal(picking(), false);
  });

  test(`${from}: a word about a full page is not said again after the turn`, async () => {
    seen.phone = phone;
    draft = doc(...Array.from({ length: 60 }, (_, i) => `b${i}`));
    profile();
    await shows('old');
    await edit();
    await onEmptyCell();
    assert.equal(picking(), false);
    if (phone) assert.equal(seen.notice, '60 blocks at most');
    seen.notice = '';
    await turn();
    if (phone) await turn();
    assert.equal(seen.notice, '');
  });
}

test('a press on duplicate at 60 blocks makes no copy and says so', async () => {
  seen.phone = true;
  draft = doc(...Array.from({ length: 59 }, (_, i) => `b${i}`));
  profile();
  await shows('old');
  await edit();
  const duplicate = async () => {
    flushSync(() => seen.press());
    await until(() => seen.modal !== null, 'the block is open');
    flushSync(() => seen.modal!.onDuplicate());
    await settle();
    assert.equal(seen.modal, null);
    return [desk.latest.current.length, seen.notice];
  };
  assert.deepEqual(await duplicate(), [60, '']);
  assert.deepEqual(await duplicate(), [60, '60 blocks at most']);
});

test('the page under the bar never asks for the card, on a computer or a phone', async () => {
  forgetFollowing();
  seen.phone = false;
  profile();
  await shows('old');
  await settle();
  await turn();
  await settle();
  assert.deepEqual(asked.filter((path) => path === '/api/users/ann'), []);
});
