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
    if (!specifier.startsWith('.') || !context.parentURL?.includes('/web/src/')) return next(specifier, context);
    const parent = new URL(context.parentURL);
    const base = new URL(specifier, parent).href;
    const file = [`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base;
    return { url: file + parent.search, shortCircuit: true };
  },
  load(url, context, next) {
    if (/\.css(\?|$)/.test(url)) return { format: 'module', source: '', shortCircuit: true };
    if (!/\/web\/src\/[^/]+\.tsx?(\?|$)/.test(url)) return next(url, context);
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
  scrollTo: nothing,
  scrollY: 0,
  innerWidth: 1280,
  innerHeight: 800,
  matchMedia: (query: string) => ({ matches: query.includes('min-width'), addEventListener: nothing, removeEventListener: nothing }),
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

const post = { slug: 'hello', title: 'hello', description: '', published_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', body_html: '', author: 'ann', tags: [] };
const themeScript = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');

globalThis.fetch = (async (input: string) => {
  asked.push(input);
  return new Response(JSON.stringify(input === '/api/posts' ? [post] : post), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

function start(path: string) {
  html = nodeOf('html');
  root = nodeOf('div');
  asked = [];
  for (const name of Object.keys(heard)) delete heard[name];
  const url = new URL(path, 'http://localhost');
  Object.assign(globalThis, {
    document: { ...page, documentElement: html, body: nodeOf('body'), images: [], head: nodeOf('head'), querySelector: () => null, getElementById: (id: string) => (id === 'root' ? root : null) },
    location: { pathname: url.pathname, search: '', hash: '', href: url.href, origin: url.origin },
    history: { state: null, pushState: nothing, replaceState: nothing }
  });
}

async function open(path: string) {
  start(path);
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  await import(`../src/main.tsx?run=${++run}`);
  await settle();
}

afterEach(() => {
  mock.timers.reset();
  kept = {};
  storage = 'working';
});

for (const how of ['blocked', 'full'] as const) {
  test(`storage ${how}: the first script sets the dark theme`, () => {
    storage = how;
    start('/');
    (0, eval)(themeScript);
    assert.equal(theme(), 'dark');
  });

  test(`storage ${how}: the post list and a post draw`, async () => {
    storage = how;
    await open('/');
    assert.ok(shown('post-hello'));
    mock.timers.reset();
    await open('/hello');
    assert.ok(shown('blog-theme'));
    assert.deepEqual([...new Set(asked)], ['/api/posts/hello']);
  });

  test(`storage ${how}: the theme button switches both ways without an error`, async () => {
    storage = how;
    await open('/');
    await press('id', 'blog-theme');
    assert.equal(theme(), 'paper');
    await press('id', 'blog-theme');
    assert.equal(theme(), 'dark');
  });
}

test('storage working: the theme is kept over a reload', async () => {
  await open('/');
  assert.equal(theme(), 'dark');
  assert.deepEqual(kept, {});
  await press('id', 'blog-theme');
  assert.deepEqual(kept, { 'blog-theme': 'paper' });
  mock.timers.reset();
  start('/');
  (0, eval)(themeScript);
  assert.equal(theme(), 'paper');
  await open('/');
  assert.equal(theme(), 'paper');
});
