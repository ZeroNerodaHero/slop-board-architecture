import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { ReactElement, ReactNode } from 'react';
import ts from 'typescript';

import { passSeconds, startClock } from './clock.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.\.?\//.test(specifier) || !context.parentURL?.includes('/src/')) return next(specifier, context);
    const base = new URL(specifier, context.parentURL).href;
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href)));
    return next(hit ?? specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const nothing = () => undefined;
const page = { pathname: '/groups', href: 'https://example.test/groups', origin: 'https://example.test', host: 'example.test', protocol: 'https:', search: '', hash: '' };
const media = () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing });
const doc = Object.assign(new EventTarget(), {
  nodeType: 9,
  nodeName: '#document',
  activeElement: null,
  visibilityState: 'visible',
  cookie: '',
  title: '',
  documentElement: { dataset: {}, style: {}, classList: { toggle: nothing, add: nothing, remove: nothing } },
  querySelector: () => null,
  getElementById: () => null
});
const events = new EventTarget();
const kept = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: page,
  document: doc,
  matchMedia: media,
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events)
});

type Held = { path: string; go: () => void };
let cookie: string | null = null;
let groups: Record<string, string[]> = {};
let asked: string[] = [];
let failing = false;
let hold: ((path: string) => boolean) | null = null;
let line: Held[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const group = (name: string, mine: boolean) => ({ name, slug: name, title: name, badge: 'AB', color: '#112233', about: '', members: 1, mine, public: true, channels: [], muted: [] });
const explore = () => {
  const mine = groups[cookie ?? ''] ?? [];
  const all = [...new Set(Object.values(groups).flat())];
  return { yours: mine.map((name) => group(name, true)), discover: all.filter((name) => !mine.includes(name)).map((name) => group(name, false)), groups_per_owner: 2 };
};
function act(method: string, path: string, body: string | undefined): Response {
  if (path === '/api/login') cookie = (JSON.parse(body ?? '{}') as { name: string }).name;
  if (path === '/api/logout') cookie = null;
  const [, name, verb] = /^\/api\/groups\/([^/]+)\/(join|leave)$/.exec(path) ?? [];
  const mine = groups[cookie ?? ''] ?? [];
  if (verb) groups = { ...groups, [cookie ?? '']: verb === 'join' ? [...mine, name] : mine.filter((had) => had !== name) };
  if (method === 'POST' && path === '/api/groups') {
    const made = (JSON.parse(body ?? '{}') as { name: string }).name;
    groups = { ...groups, [cookie ?? '']: [...mine, made] };
    return json(group(made, true));
  }
  return json(path === '/api/login' ? { name: cookie } : {});
}
const LISTS = ['/api/groups', '/api/following', '/api/dms'];
function read(path: string): Response {
  if (path === '/api/explore') return failing ? json({ error: 'down' }, 502) : json(explore());
  if (path === '/api/me') return cookie ? json({ name: cookie, id: cookie }) : json({ error: 'no' }, 401);
  if (path === '/api/notifications') return json({ settings: {}, items: [] });
  if (path === '/api/oauth/providers') return json({ providers: [] });
  return json(LISTS.includes(path) ? [] : {});
}
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = new URL(String(input instanceof Request ? input.url : input), page.href).pathname;
  const method = init?.method ?? 'GET';
  asked.push(`${method} ${path}`);
  const answer = method === 'GET' ? read(path) : act(method, path, init?.body as string | undefined);
  if (hold?.(path)) await new Promise<void>((go) => line.push({ path, go }));
  return answer;
}) as typeof fetch;

const { QueryClientProvider } = await import('@tanstack/react-query');
const { Provider } = await import('jotai');
const { createElement, isValidElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { ExplorePage } = await import('../src/app/explore/ExplorePage.tsx');
const { UserPanel } = await import('../src/shared-components/UserPanel.tsx');
const { api } = await import('../src/infra/api.ts');
const auth = await import('../src/infra/atoms/auth-atoms.ts');
const servers = await import('../src/infra/atoms/groups-atoms.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } });

const asks = () => asked.filter((what) => what === 'GET /api/explore').length;
const pause = (ms = 20) => new Promise((done) => setTimeout(done, ms));
async function settle() {
  await pause();
  while (queryClient.isFetching() > 0) await pause();
  await pause();
}
const release = (path?: string) => {
  const going = line.filter((held) => !path || held.path === path);
  line = line.filter((held) => !going.includes(held));
  for (const held of going) held.go();
};

let shown: string[] | null = null;
const history: (string[] | null)[] = [];
function yoursIn(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(yoursIn);
  if (!isValidElement(node)) return [];
  const { id, children } = (node as ReactElement<{ id?: string; children?: ReactNode }>).props;
  const own = id?.startsWith('server-open-') ? [id.slice('server-open-'.length)] : [];
  return [...own, ...yoursIn(children)];
}
const has = (node: ReactNode, id: string): boolean =>
  Array.isArray(node) ? node.some((one) => has(one, id)) : isValidElement<{ id?: string; children?: ReactNode }>(node) && (node.props.id === id || has(node.props.children, id));
function Page() {
  const drawn = ExplorePage();
  shown = has(drawn, 'groups') ? yoursIn(drawn) : null;
  history.push(shown);
  return null;
}
function Panel() {
  UserPanel();
  return null;
}
const sidebar = () => store.get(servers.myServersAtom)?.map((server) => server.name);

const mounted: (() => void)[] = [];
function mount(...parts: (() => null)[]): () => void {
  const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener: nothing, removeEventListener: nothing, textContent: '' };
  const root = createRoot(box as unknown as Element);
  const kids = parts.map((part) => createElement(part, { key: part.name }));
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, kids)))));
  let gone = false;
  const stop = () => {
    if (!gone) root.unmount();
    gone = true;
  };
  mounted.push(stop);
  return stop;
}
async function open(name: string | null) {
  cookie = name;
  const stop = mount(Panel, Page);
  await settle();
  assert.deepEqual(shown, groups[name ?? ''] ?? []);
  asked = [];
  return stop;
}

beforeEach(() => {
  groups = { ann: ['otters'], bob: ['crabs'] };
  asked = [];
  failing = false;
  shown = null;
  history.length = 0;
});

afterEach(async () => {
  mock.timers.reset();
  hold = null;
  release();
  mounted.splice(0).forEach((stop) => stop());
  await settle();
  failing = false;
  auth.forgetMe();
  store.set(auth.meAtom, undefined);
  servers.forgetMyServers();
  queryClient.clear();
  kept.clear();
});

after(() => queryClient.clear());

test('the page and the sidebar asking at the same moment send one request', async () => {
  cookie = 'ann';
  store.set(auth.meAtom, 'ann');
  mount(Panel, Page);
  await settle();
  assert.equal(asks(), 1);
  assert.deepEqual(shown, ['otters']);
  assert.deepEqual(sidebar(), ['otters']);
});

test('the page takes the answer the sidebar just got', async () => {
  cookie = 'ann';
  mount(Panel);
  await settle();
  assert.equal(asks(), 1);
  mount(Page);
  await settle();
  assert.equal(asks(), 1);
  assert.deepEqual(shown, ['otters']);
});

for (const [when, waits] of [
  ['after', false],
  ['before', true]
] as const) {
  test(`a page that asked before the name is known shares with the sidebar, name known ${when} the answer`, async () => {
    cookie = 'ann';
    hold = (path) => path === (waits ? '/api/explore' : '/api/me');
    mount(Panel, Page);
    await pause(60);
    release();
    await settle();
    assert.equal(asks(), 1);
    assert.deepEqual(shown, ['otters']);
    assert.deepEqual(sidebar(), ['otters']);
  });
}

test('an answer older than ten seconds is asked for again', async (t) => {
  cookie = 'ann';
  mount(Panel);
  await settle();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 11_000);
  groups = { ...groups, ann: ['otters', 'moles'] };
  mount(Page);
  await settle();
  assert.equal(asks(), 2);
  assert.deepEqual(shown, ['otters', 'moles']);
});

test('opening the page again asks again', async () => {
  cookie = 'ann';
  mount(Panel);
  const close = mount(Page);
  await settle();
  assert.equal(asks(), 1);
  close();
  groups = { ...groups, ann: ['otters', 'moles'] };
  mount(Page);
  await settle();
  assert.equal(asks(), 2);
  assert.deepEqual(shown, ['otters', 'moles']);
});

test('a group changed in another tab is not hidden by the shared answer', async () => {
  cookie = 'ann';
  mount(Panel);
  await settle();
  groups = { ...groups, ann: ['otters', 'moles'] };
  kept.set('groups-mark', String(Date.now()));
  mount(Page);
  await settle();
  assert.equal(asks(), 2);
  assert.deepEqual(shown, ['otters', 'moles']);
});

test('a login in another tab is not given the answer shared before it', async () => {
  cookie = 'ann';
  mount(Panel);
  await settle();
  cookie = 'bob';
  kept.set('login-mark', `${Date.now()}.other 0`);
  mount(Page);
  await settle();
  assert.deepEqual(shown, ['crabs']);
});

test('an account that is gone leaves no request behind for its late answer', async () => {
  await open('ann');
  hold = (path) => path === '/api/explore';
  void servers.loadServers();
  await pause();
  hold = null;
  await auth.logout();
  await settle();
  const before = asks();
  release();
  await settle();
  assert.equal(asks(), before);
  assert.deepEqual(shown, []);
});

for (const [what, change, now] of [
  ['joining', () => servers.joinGroup('crabs'), ['otters', 'crabs']],
  ['leaving', () => servers.leaveGroup('otters'), []],
  ['creating', () => servers.createGroup({ name: 'moles', badge: 'MO', color: '#112233', about: '', public: true }), ['otters', 'moles']],
  ['joining from the room', () => api.joinGroup('crabs'), ['otters', 'crabs']],
  ['leaving from the room', () => api.leaveGroup('otters'), []]
] as const) {
  test(`${what} right after a fresh answer shows on the way to the page, never the old list first`, async () => {
    cookie = 'ann';
    mount(Panel);
    await settle();
    await change();
    mount(Page);
    await settle();
    assert.deepEqual(shown, now);
    assert.ok(history.every((list) => list === null || String(list) === String(now)));
  });

  test(`${what} while an older request is running shows the newest list`, async () => {
    cookie = 'ann';
    store.set(auth.meAtom, 'ann');
    hold = (path) => path === '/api/explore';
    mount(Panel, Page);
    await pause();
    hold = null;
    const done = change();
    await pause();
    release();
    await done;
    await settle();
    assert.deepEqual(shown, now);
    assert.deepEqual(sidebar(), now);
  });
}

for (const [what, change, now] of [
  ['signing out', () => auth.logout(), []],
  ['switching accounts', () => auth.login('bob', 'pw'), ['crabs']]
] as const) {
  test(`${what} shows the new list and nothing of the old one`, async () => {
    await open('ann');
    history.length = 0;
    hold = (path) => path === '/api/explore';
    await change();
    await pause(40);
    assert.equal(shown, null);
    assert.ok(!sidebar()?.includes('otters'));
    hold = null;
    release();
    await settle();
    assert.deepEqual(shown, now);
    assert.equal(asks(), 1);
    assert.ok(!history.slice(1).some((list) => list?.includes('otters')));
  });

  test(`${what} with a request still running drops its answer`, async () => {
    cookie = 'ann';
    hold = (path) => path === '/api/explore';
    mount(Panel, Page);
    await pause(40);
    hold = null;
    await change();
    await settle();
    assert.deepEqual(shown, now);
    release();
    await settle();
    assert.deepEqual(shown, now);
    assert.ok(!sidebar()?.includes('otters'));
    assert.ok(!history.some((list) => list?.includes('otters')));
  });

  test(`${what} when the new request fails shows nothing of the old account`, async () => {
    await open('ann');
    failing = true;
    await change();
    await pause(1500);
    await settle();
    assert.equal(shown, null);
    assert.deepEqual(sidebar() ?? [], []);
  });
}

test('signing in before the first name is known drops what was asked before it', async () => {
  cookie = 'ann';
  hold = (path) => path === '/api/me';
  mount(Panel, Page);
  await settle();
  assert.deepEqual(shown, ['otters']);
  await auth.login('bob', 'pw');
  await settle();
  assert.deepEqual(shown, ['crabs']);
  assert.deepEqual(sidebar(), ['crabs']);
});

test('signing out, in as another and back never shows the other list', async () => {
  await open('ann');
  await auth.logout();
  await auth.login('bob', 'pw');
  await settle();
  assert.deepEqual(shown, ['crabs']);
  history.length = 0;
  await auth.login('ann', 'pw');
  await settle();
  assert.deepEqual(shown, ['otters']);
  assert.ok(!history.slice(1).some((list) => list?.includes('crabs')));
});

for (const name of [null, 'ann']) {
  test(`${name ? 'a member' : 'a visitor'} who opened the page in a short break gets the list by itself`, async () => {
    cookie = name;
    store.set(auth.meAtom, name);
    failing = true;
    startClock();
    mount(Page);
    await passSeconds(2);
    assert.equal(shown, null);
    const before = asks();
    failing = false;
    await passSeconds(30);
    assert.equal(asks(), before + 1);
    assert.deepEqual(shown, groups[name ?? ''] ?? []);
  });
}
