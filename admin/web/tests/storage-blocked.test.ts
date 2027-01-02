import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
const built = new Map<string, string>();
const build = (file: string) => {
  const source = built.get(file) ?? ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions, fileName: file }).outputText;
  built.set(file, source);
  return source;
};

registerHooks({
  resolve(specifier, context, next) {
    const shared = specifier.startsWith('@/');
    if ((!shared && !specifier.startsWith('.')) || !context.parentURL?.includes('/web/src/')) return next(specifier, context);
    const parent = new URL(context.parentURL);
    const base = shared ? new URL(`../src/site/${specifier.slice(2)}`, import.meta.url).href : new URL(specifier, parent).href;
    const file = [`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base;
    return { url: file + parent.search, shortCircuit: true };
  },
  load(url, context, next) {
    if (/\.css(\?|$)/.test(url)) return { format: 'module', source: '', shortCircuit: true };
    if (!/\/web\/src\/.+\.tsx?(\?|$)/.test(url)) return next(url, context);
    return { format: 'module', source: build(fileURLToPath(url)), shortCircuit: true };
  }
});

type FakeNode = Record<string, unknown> & { kids: FakeNode[]; attrs: Record<string, string>; dataset: Record<string, string> };
type Handlers = Record<string, (e: unknown) => void>;

const nothing = () => undefined;
const heard: Record<string, Set<(e: unknown) => void>> = {};
const listen = (name: string, fn: (e: unknown) => void) => (heard[name] ??= new Set()).add(fn);
const unlisten = (name: string, fn: (e: unknown) => void) => heard[name]?.delete(fn);
const box = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null };

function nodeOf(name: string): FakeNode {
  const node: FakeNode = {
    kids: [],
    children: [],
    attrs: {},
    dataset: {},
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing },
    textContent: '',
    addEventListener: nothing,
    removeEventListener: nothing,
    removeAttribute: nothing,
    focus: nothing,
    getContext: () => null,
    getBoundingClientRect: () => box,
    closest: () => null,
    matches: () => false,
    querySelectorAll: () => []
  };
  const take = (kid: FakeNode) => (node.kids = node.kids.filter((k) => k !== kid));
  node.setAttribute = (key: string, value: unknown) => (node.attrs[key] = String(value));
  node.appendChild = (kid: FakeNode) => {
    take(kid);
    node.kids.push(kid);
  };
  node.insertBefore = (kid: FakeNode, before: FakeNode) => {
    take(kid);
    node.kids.splice(node.kids.indexOf(before), 0, kid);
  };
  node.removeChild = take;
  return node;
}

page.createElement = nodeOf;
page.createElementNS = (_: string, name: string) => nodeOf(name);
page.createTextNode = (text: string) => ({ nodeType: 3, ownerDocument: page, kids: [], attrs: {}, nodeValue: text });

class Watcher {
  observe = nothing;
  disconnect = nothing;
}

let html = nodeOf('html');
let root = nodeOf('div');
let kept: Record<string, string> = {};
let storage: 'working' | 'full' | 'blocked' = 'working';
let asked: string[] = [];
let looked: number[] = [];
let scrolled = 0;
let wide = true;
let sized = new Set<() => void>();
let threadPage: (page: number) => unknown = () => null;
let run = 0;

const store = {
  getItem: (key: string) => kept[key] ?? null,
  setItem: (key: string, value: string) => {
    if (storage === 'full') throw new DOMException('full', 'QuotaExceededError');
    kept[key] = value;
  },
  removeItem: (key: string) => delete kept[key]
};
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  get: () => {
    if (storage === 'blocked') throw new DOMException('Access is denied for this document.', 'SecurityError');
    return store;
  }
});
Object.assign(globalThis, {
  window: globalThis,
  HTMLIFrameElement: class {},
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  scrollTo: () => scrolled++,
  scrollY: 0,
  innerWidth: 1280,
  innerHeight: 800,
  matchMedia: (query: string) => ({
    get matches() {
      return wide && query.includes('min-width');
    },
    addEventListener: (_: string, fn: () => void) => sized.add(fn),
    removeEventListener: (_: string, fn: () => void) => sized.delete(fn)
  }),
  addEventListener: listen,
  removeEventListener: unlisten,
  dispatchEvent: (e: Event) => [...(heard[e.type] ?? [])].forEach((fn) => fn(e))
});

const all = (node: FakeNode = root): FakeNode[] => [node, ...node.kids.flatMap(all)];
const find = (key: string, value: string) => all().find((node) => node.attrs[key] === value);
const shown = (id: string) => find('id', id) !== undefined;
const theme = () => html.dataset.theme;

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((done) => setImmediate(done));
};

const propsOf = (node: FakeNode) => node[Object.keys(node).find((name) => name.startsWith('__reactProps$'))!] as Handlers;

async function press(key: string, value: string) {
  const node = find(key, value);
  assert.ok(node, `no ${key}=${value} on the page`);
  propsOf(node).onClick({ preventDefault: nothing, button: 0 });
  await settle();
}

const N = 24;
const line = Array.from({ length: N }, () => 1);
const board = { slug: 'random', title: 'random', description: '', belong: '', dont: '', note: '', hue: 20, slots: 150, bumpLimit: 300, postMax: 4000, strictSfw: false, autoArchive: true, siteModsOnly: false, category: 'other', threads: 0, position: 0, archivedAt: null };
const totals = { users: 1, groups: 1, joins: 1, follows: 1, dms: 1, messages: 1, active_24h: 1, active_7d: 1, channels: 1, emotes: 1 };
let user: string | null = 'ann';
let editing = 'on';
let manager = false;

function answer(path: string, range: string | null): unknown {
  if (path === '/api/me') return { user, github: null, editing, manager };
  if (path === '/api/login') return { user: (user = 'ann') };
  if (path === '/api/site') return { online: 1, voice: 0 };
  if (path === '/api/overview') {
    const series = { signups: line, groups: line, joins: line, follows: line, links: line, channels: line, emotes: line, bans: line };
    return { range, start: 0, step: 3600, n: N, series, cumulative: series, messages: { per: line, channels: 1, floor: false }, totals };
  }
  if (/^\/api\/(users|groups)\/[^/]+$/.test(path)) return null;
  if (path === '/api/boards-admin/boards') return { boards: [board, { ...board, slug: 'music', position: 1 }] };
  return { rows: [], page: 0, more: false, actors: [] };
}

globalThis.fetch = (async (input: string) => {
  const url = new URL(input, 'http://localhost');
  const listed = url.pathname === '/api/boards-admin/boards/random/threads' ? Number(url.searchParams.get('page')) : null;
  if (listed) looked.push(listed);
  asked.push(url.pathname + (url.searchParams.has('range') ? `?range=${url.searchParams.get('range')}` : ''));
  return new Response(JSON.stringify((listed !== null && (await threadPage(listed))) || answer(url.pathname, url.searchParams.get('range'))), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

async function open(path: string) {
  html = nodeOf('html');
  root = nodeOf('div');
  asked = [];
  looked = [];
  scrolled = 0;
  sized = new Set();
  for (const name of Object.keys(heard)) delete heard[name];
  const url = new URL(path, 'http://localhost');
  Object.assign(globalThis, {
    document: { ...page, documentElement: html, body: nodeOf('body'), hidden: false, visibilityState: 'visible', getElementById: () => root },
    location: { pathname: url.pathname, search: '', hash: '', href: url.href, origin: url.origin },
    history: { state: null, pushState: (_: unknown, __: string, to: string) => (globalThis.location.pathname = to), replaceState: nothing }
  });
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  await import(`../src/main.tsx?run=${++run}`);
  await settle();
}

async function visit(path: string) {
  history.pushState(null, '', path);
  dispatchEvent(new Event('admin:navigate'));
  await settle();
}

async function signIn() {
  for (const id of ['login-username', 'login-password']) propsOf(find('id', id)!).onChange({ target: { value: 'ann' } });
  await settle();
  propsOf(find('id', 'login')!).onSubmit({ preventDefault: nothing });
  await settle();
}

afterEach(() => {
  mock.timers.reset();
  kept = {};
  storage = 'working';
  user = 'ann';
  editing = 'on';
  manager = false;
  wide = true;
  threadPage = () => null;
});

for (const how of ['blocked', 'full'] as const) {
  test(`storage ${how}: the login page draws and its theme button works`, async () => {
    storage = how;
    user = null;
    await open('/');
    assert.ok(shown('login'));
    assert.equal(theme(), 'dark');
    await press('id', 'theme');
    assert.equal(theme(), 'paper');
    await press('id', 'theme');
    assert.equal(theme(), 'dark');
  });

  test(`storage ${how}: a theme picked while signed out can be switched back after signing in`, async () => {
    storage = how;
    user = null;
    await open('/');
    await press('id', 'theme');
    await signIn();
    assert.ok(shown('overview'));
    assert.equal(theme(), 'paper');
    await press('id', 'theme');
    assert.equal(theme(), 'dark');
  });

  test(`storage ${how}: the overview range buttons work`, async () => {
    storage = how;
    await open('/');
    assert.ok(shown('overview'));
    assert.ok(asked.includes('/api/overview?range=7d'));
    await press('data-value', '24h');
    assert.ok(asked.includes('/api/overview?range=24h'));
    assert.equal(find('data-value', '24h')!.attrs['aria-checked'], 'true');
  });

  test(`storage ${how}: a board page draws, and its settings stay closed on the next board`, async () => {
    storage = how;
    await open('/boards/random');
    assert.ok(shown('board-page'));
    assert.ok(!shown('sheet-expand'));
    await press('id', 'sheet-collapse');
    assert.ok(shown('sheet-expand'));
    await visit('/boards/music');
    assert.ok(shown('board-page'));
    assert.ok(shown('sheet-expand'));
  });
}

test('storage working: theme, range and board settings are kept over a reload', async () => {
  await open('/boards/random');
  assert.deepEqual(kept, { 'admin.board-sheet.width': '400', 'admin.board-sheet.collapsed': '0' });
  await press('id', 'sheet-collapse');
  await press('id', 'theme');
  await visit('/');
  await press('data-value', '30d');
  assert.deepEqual(kept, { 'admin.board-sheet.width': '400', 'admin.board-sheet.collapsed': '1', 'admin.theme': 'paper', 'admin.range': '30d' });
  mock.timers.reset();
  await open('/boards/random');
  assert.equal(theme(), 'paper');
  assert.ok(shown('sheet-expand'));
  await visit('/');
  assert.ok(asked.includes('/api/overview?range=30d'));
});

test('a thread address opens the folded panel with its posts, and leaving it brings the settings back', async () => {
  kept['admin.board-sheet.collapsed'] = '1';
  await open('/boards/random/hello-1a2b3c');
  assert.ok(shown('board-page'));
  assert.ok(shown('thread-panel'));
  assert.ok(!shown('sheet-expand'));
  assert.ok(asked.includes('/api/boards-admin/boards/random/threads/hello-1a2b3c/posts'));
  assert.ok(find('id', 'board-sheet')!.attrs.class.split(' ').includes('invisible'));
  const before = asked.length;
  await visit('/boards/random');
  assert.ok(!shown('thread-panel'));
  assert.ok(!shown('sheet-expand'));
  assert.ok(!find('id', 'board-sheet')!.attrs.class.split(' ').includes('invisible'));
  assert.equal(asked.length, before);
});

test('storage full: a value another tab saves later wins over the one that could not be saved', async () => {
  storage = 'full';
  user = null;
  await open('/');
  await press('id', 'theme');
  kept['admin.theme'] = 'dark';
  await signIn();
  assert.equal(find('id', 'theme')!.attrs['aria-label'], 'paper theme');
});

const row = (slug: string) => ({ slug, subject: `about ${slug}`, replies: 0, images: 0, bumpedAt: 1, createdAt: 1, sticky: false, locked: false, sunk: false, archivedAt: null, archiveReason: null });
const pageOf = (page: number, more: boolean, ...slugs: string[]) => ({ rows: [row(`page-${page}`), ...slugs.map(row)], page, more });

async function resize(to: boolean) {
  wide = to;
  for (const fn of [...sized]) fn();
  await settle();
}

function trail() {
  let entries = [{ path: '/elsewhere', state: null as unknown }, { path: location.pathname, state: null as unknown }];
  let at = 1;
  const enter = () => (globalThis.location.pathname = entries[at].path);
  Object.assign(globalThis, {
    history: {
      get state() {
        return entries[at].state;
      },
      pushState: (state: unknown, _: string, path: string) => {
        entries = [...entries.slice(0, ++at), { path, state }];
        enter();
      },
      replaceState: (state: unknown, _: string, path: string) => {
        entries[at] = { path, state };
        enter();
      },
      back: () =>
        setImmediate(() => {
          at--;
          enter();
          dispatchEvent(new Event('popstate'));
        })
    }
  });
  return () => entries.slice(0, at + 1).map((e) => e.path);
}

test('phone: the back arrow closes a thread opened from the list and leaves no step behind', async () => {
  wide = false;
  threadPage = (page) => pageOf(page, false, 'a-1');
  await open('/boards/random');
  const paths = trail();
  for (let i = 0; i < 2; i++) {
    await press('id', 'thread-open-a-1');
    assert.deepEqual(paths(), ['/elsewhere', '/boards/random', '/boards/random/a-1']);
    assert.ok(!shown('board-page'));
    assert.equal(find('id', 'back')!.attrs['aria-label'], 'back to threads');
    await press('id', 'back');
    assert.deepEqual(paths(), ['/elsewhere', '/boards/random']);
    assert.ok(shown('board-page'));
    assert.equal(scrolled, i + 1);
  }
});

test('phone: the back arrow on a thread opened by its link shows the top of the board in its place', async () => {
  wide = false;
  await open('/boards/random/a-1');
  const paths = trail();
  await press('id', 'back');
  assert.deepEqual(paths(), ['/elsewhere', '/boards/random']);
  assert.ok(shown('board-page'));
  assert.equal(scrolled, 1);
});

for (const [from, to] of [['/users/00000000-0000-4000-8000-000000000000', '/users'], ['/groups/cats', '/groups']]) {
  test(`the back arrow on ${from.split('/')[1]} still adds a step to the search`, async () => {
    await open(from);
    const paths = trail();
    await press('id', 'back');
    assert.deepEqual(paths(), ['/elsewhere', from, to]);
  });
}

test('phone: a thread missing from the first page asks for no further pages', async () => {
  wide = false;
  threadPage = (page) => pageOf(page, true);
  await open('/boards/random/far-1');
  assert.ok(!shown('board-page'));
  assert.deepEqual(looked, []);
});

test('a phone widened to a computer looks for the missing thread, and narrowing stops it', async () => {
  wide = false;
  const held: (() => void)[] = [];
  threadPage = (page) => (page ? new Promise((done) => held.push(() => done(pageOf(page, true)))) : pageOf(0, true));
  await open('/boards/random/far-1');
  assert.deepEqual(looked, []);
  await resize(true);
  assert.ok(shown('thread-panel'));
  assert.deepEqual(looked, [1]);
  held.shift()!();
  await settle();
  assert.deepEqual(looked, [1, 2]);
  await resize(false);
  held.shift()!();
  await settle();
  assert.deepEqual(looked, [1, 2]);
});

test('computer: the lookup ends at the page that has the thread', async () => {
  threadPage = (page) => (page === 2 ? pageOf(page, true, 'far-1') : pageOf(page, true));
  await open('/boards/random/far-1');
  assert.deepEqual(looked, [1, 2]);
  assert.ok(all().some((node) => node.textContent === 'about far-1' || node.nodeValue === 'about far-1'));
});

test('computer: closing the panel stops the lookup', async () => {
  const held: (() => void)[] = [];
  threadPage = (page) => (page ? new Promise((done) => held.push(() => done(pageOf(page, true)))) : pageOf(0, true));
  await open('/boards/random/far-1');
  assert.deepEqual(looked, [1]);
  await visit('/boards/random');
  held.shift()!();
  await settle();
  assert.deepEqual(looked, [1]);
});

test('computer: a loaded thread, or a list with no further page, asks for nothing more', async () => {
  threadPage = (page) => pageOf(page, true, 'near-1');
  await open('/boards/random/near-1');
  assert.deepEqual(looked, []);
  mock.timers.reset();
  threadPage = (page) => pageOf(page, false);
  await open('/boards/random/far-1');
  assert.deepEqual(looked, []);
});

const entries = () =>
  all()
    .filter((node) => node.attrs.role === 'tab' && node.attrs.id?.startsWith('tab-'))
    .map((node) => node.attrs.id.slice(4));
const marked = () =>
  all()
    .filter((node) => node.attrs.id?.startsWith('tab-') && node.attrs['aria-selected'] === 'true')
    .map((node) => node.attrs.id.slice(4));

for (const [who, edits, manages, seen] of [
  ['the owner', 'on', true, 'overview users groups blog boards news bans uploads accounts'],
  ['an editor', 'on', false, 'overview users groups blog boards news bans uploads'],
  ['a viewer', 'off', false, 'overview users groups']
] as const) {
  test(`${who} sees these side bar entries: ${seen}`, async () => {
    editing = edits;
    manager = manages;
    await open('/');
    assert.deepEqual(entries(), seen.split(' '));
  });
}

for (const [path, tab, asks] of [
  ['/boards', 'boards', 'boards'],
  ['/boards/random', 'boards', 'boards/random/threads'],
  ['/boards/random/a-1', 'boards', 'boards/random/threads/a-1/posts'],
  ['/news', 'news', 'news'],
  ['/bans', 'bans', 'board-bans'],
  ['/uploads', 'uploads', 'board-uploads']
]) {
  test(`${path} marks ${tab} and loads its own page`, async () => {
    await open(path);
    assert.deepEqual(marked(), [tab]);
    assert.ok(asked.includes(`/api/boards-admin/${asks}`), asked.join(' '));
    assert.ok(!shown('boards-view'));
  });

  test(`${path} shows a viewer the overview`, async () => {
    editing = 'off';
    await open(path);
    assert.deepEqual(marked(), ['overview']);
    assert.ok(!asked.some((a) => a.startsWith('/api/boards-admin/')));
  });
}

test('back to the uploads shows the pages loaded before, and the side bar starts at the first page', async () => {
  const upload = (id: string) => ({ id, kind: 'pdf', board: 'random', thread: 'a-1', post: 1, poster: null, removed: false, createdAt: 1 });
  const plain = globalThis.fetch;
  const pages: number[] = [];
  let hold: Promise<void> | null = null;
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input, 'http://localhost');
    if (url.pathname !== '/api/boards-admin/board-uploads') return plain(input);
    const page = Number(url.searchParams.get('page') ?? 0);
    pages.push(page);
    await hold;
    return new Response(JSON.stringify({ rows: [upload(`u${page}`)], page, more: page < 2 }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    await open('/uploads');
    trail();
    await press('id', 'uploads-more');
    assert.ok(shown('upload-take-down-u0') && shown('upload-take-down-u1'));
    await visit('/boards/random/a-1');
    assert.ok(!shown('uploads'));
    let release = nothing as () => void;
    hold = new Promise((done) => (release = done));
    pages.length = 0;
    history.back();
    await settle();
    assert.equal(location.pathname, '/uploads');
    assert.ok(shown('upload-take-down-u0') && shown('upload-take-down-u1'));
    assert.deepEqual([...new Set(pages)], [0, 1]);
    release();
    await settle();
    assert.ok(shown('upload-take-down-u1'));
    await press('id', 'tab-bans');
    pages.length = 0;
    await press('id', 'tab-uploads');
    assert.deepEqual([...new Set(pages)], [0]);
    assert.ok(!shown('upload-take-down-u1'));
  } finally {
    globalThis.fetch = plain;
  }
});
