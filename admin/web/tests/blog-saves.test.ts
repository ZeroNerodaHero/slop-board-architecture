import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const empty = (...names: string[]) => names.map((name) => `export const ${name} = () => null;`).join('');
const PROBES: Record<string, string> = {
  '/Accounts.tsx': empty('Accounts'),
  '/Audit.tsx': empty('AuditPanel'),
  '/BoardPosts.tsx': empty('BoardPosts'),
  '/Boards.tsx': empty('Boards'),
  '/BoardThreads.tsx': empty('BoardThreads'),
  '/BoardViews.tsx': empty('NewsView', 'BansView'),
  '/Uploads.tsx': empty('UploadsView'),
  '/board-kit.tsx': 'export const KeptLists = ({ children }) => children;',
  '/ChangePassword.tsx': empty('ChangePassword'),
  '/GroupPage.tsx': empty('GroupPage'),
  '/Overview.tsx': empty('Overview'),
  '/Search.tsx': empty('Search'),
  '/UserPage.tsx': empty('UserPage'),
  '/theme.tsx': empty('ThemeToggle'),
  '/TagPicker.tsx': empty('TagPicker'),
  '/blog-images.ts': 'export const groupImages = () => undefined;',
  '/Shell.tsx': 'export const Shell = (props) => { globalThis.seen.shell = props; return props.children; };',
  '/ui.tsx': `import { createElement } from 'react';
    export const Button = ({ variant, size, ...props }) => createElement('button', props);
    export const buttonClass = () => '';
    export const Tooltip = ({ children }) => children;
    export const ExternalLink = () => null;
    export const Notice = (props) => { globalThis.seen[props.id] = props; return null; };
    export const ConfirmDialog = (props) => { globalThis.seen[props.id] = props; return null; };`
};

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('.') || !context.parentURL?.includes('/admin/web/src/')) return next(specifier, context);
    const base = new URL(specifier, context.parentURL).href;
    return next([`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base, context);
  },
  load(url, context, next) {
    const source = Object.entries(PROBES).find(([name]) => url.endsWith(`/src${name}`))?.[1];
    if (source) return { format: 'module', source, shortCircuit: true };
    if (!/\/src\/[^/]+\.tsx?$/.test(url)) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions, fileName: fileURLToPath(url) }).outputText, shortCircuit: true };
  }
});

type Props = Record<string, unknown> & { onChange?: (e: unknown) => void; onClick?: () => void; disabled?: boolean };
type FakeNode = Record<string, unknown> & { kids: FakeNode[] };
const nothing = () => undefined;
const heard: Record<string, Set<(e: unknown) => void>> = {};
const listen = (name: string, fn: (e: unknown) => void) => (heard[name] ??= new Set()).add(fn);
const unlisten = (name: string, fn: (e: unknown) => void) => heard[name]?.delete(fn);
const tell = (name: string, e: unknown = {}) => [...(heard[name] ?? [])].forEach((fn) => fn(e));

const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null };
const nodeOf = (name: string): FakeNode => {
  const node: FakeNode = {
    kids: [],
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: {},
    textContent: '',
    addEventListener: nothing,
    removeEventListener: nothing,
    setAttribute: nothing,
    removeAttribute: nothing,
    focus: nothing
  };
  const take = (kid: FakeNode) => (node.kids = node.kids.filter((k) => k !== kid));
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
};
page.createElement = nodeOf;
page.createElementNS = (_: string, name: string) => nodeOf(name);
page.createTextNode = (text: string) => ({ nodeType: 3, ownerDocument: page, kids: [], nodeValue: text });

const doc = { ...page, documentElement: nodeOf('html'), visibilityState: 'visible', addEventListener: listen, removeEventListener: unlisten };
Object.assign(globalThis, {
  window: globalThis,
  seen: {},
  location: { pathname: '/blog', search: '', hash: '', href: 'http://localhost/blog' },
  history: { pushState: (_: unknown, __: string, path: string) => (globalThis.location.pathname = path), replaceState: nothing },
  scrollTo: nothing,
  HTMLIFrameElement: class {},
  DOMParser: class {
    parseFromString() {
      return { querySelectorAll: () => [], body: { innerHTML: '' } };
    }
  },
  addEventListener: listen,
  removeEventListener: unlisten,
  dispatchEvent: (e: Event) => tell(e.type, e),
  document: doc
});

type Post = { id: string; slug: string; title: string; description: string; body_md: string; tags: string[]; published_at: string | null; updated_at: string; author: string };
type Asked = { what: string; body: Record<string, string>; keepalive: boolean; who: string; answer: (works?: boolean, status?: number) => Promise<void>; answerWith: (said: string) => Promise<void> };

let posts: Record<string, Post> = {};
let user: string | null = null;
let held: Asked[] = [];
let holding = /^$/;
let log: string[] = [];
let clock = 0;

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
};
const later = async (ms: number) => {
  mock.timers.tick(ms);
  await settle();
};
const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString();
const post = (id: string, body: string, more: Partial<Post> = {}): Post => ({ id, slug: id, title: id, description: '', body_md: body, tags: [], published_at: null, updated_at: stamp(), author: 'ann', ...more });
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function serve(what: string, body: Record<string, string>, who: string | null): Response {
  if (what === 'GET /api/me') return reply({ user, github: null, editing: 'on' });
  if (what === 'POST /api/logout') {
    user = null;
    return reply(null, 204);
  }
  if (what === 'POST /api/login') {
    user = body.username!;
    return reply({ user });
  }
  if (!who) return reply({ error: 'editing needed' }, 403);
  if (what === 'POST /api/blog/preview') return reply({ html: '' });
  if (what === 'GET /api/blog/posts') return reply(Object.values(posts));
  if (what === 'POST /api/blog/posts') return reply((posts.made = post('made', body.body_md!, { title: body.title })));
  const [, method, id, act] = /^(\w+) \/api\/blog\/posts\/(\w+)(?:\/(\w+))?$/.exec(what)!;
  const p = posts[id!];
  if (!p) return reply({ error: 'not found' }, 404);
  if (method === 'DELETE') {
    delete posts[id!];
    return reply(null, 204);
  }
  if (method === 'PUT') Object.assign(p, { title: body.title, slug: body.slug, description: body.description, body_md: body.body_md, tags: body.tags, updated_at: stamp() });
  if (act) Object.assign(p, { published_at: act === 'publish' ? stamp() : null, updated_at: stamp() });
  return reply(p);
}

globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const what = `${init?.method ?? 'GET'} ${input}`;
  const body = JSON.parse(String(init?.body ?? '{}'));
  const who = user;
  if (!what.endsWith('preview')) log.push(what);
  if (!holding.test(what)) return serve(what, body, who);
  return new Promise<Response>((done, fail) => {
    const mine: Asked = {
      what,
      body,
      who: who ?? '',
      keepalive: Boolean(init?.keepalive),
      answer: async (works = true, status = 500) => {
        held = held.filter((asked) => asked !== mine);
        done(works ? serve(what, body, who) : reply({ error: 'server is down' }, status));
        await settle();
      },
      answerWith: async (said) => {
        held = held.filter((asked) => asked !== mine);
        done(new Response(said, { status: 200, headers: { 'content-type': 'text/html' } }));
        await settle();
      }
    };
    held.push(mine);
    init?.signal?.addEventListener('abort', () => {
      held = held.filter((asked) => asked !== mine);
      fail(new DOMException('stopped', 'AbortError'));
    });
  });
}) as typeof fetch;

mock.timers.enable({ apis: ['setTimeout'] });
const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { App } = await import('../src/App.tsx');
const { go } = await import('../src/nav.ts');

type Dialog = { open: boolean; text: string; busy: boolean; onClose: () => void; onYes: () => void; onNo: () => void };
const seen = (globalThis as unknown as { seen: Record<string, Dialog> & { shell: { onOut: () => void } } }).seen;
let root: ReturnType<typeof createRoot>;
let top: FakeNode;

const propsOf = (node: FakeNode) => Object.entries(node).find(([key]) => key.startsWith('__reactProps$'))?.[1] as Props | undefined;
const all = (node: FakeNode = top): FakeNode[] => [node, ...(node.kids ?? []).flatMap((kid) => all(kid))];
const words = (node: FakeNode): string => `${node.nodeValue ?? ''}${node.textContent ?? ''}${(node.kids ?? []).map(words).join('')}`;
const find = (which: (node: FakeNode, props: Props) => boolean): Props => {
  const node = all().find((n) => propsOf(n) && which(n, propsOf(n)!));
  assert.ok(node, 'not on the page');
  return propsOf(node)!;
};
const field = (name: string) => (name === 'text' ? find((n) => n.nodeName === 'TEXTAREA') : find((_, p) => p['aria-label'] === name));
const shown = (name = 'text') => field(name).value;
const type = (text: string, name = 'text') => flushSync(() => field(name).onChange!({ target: { value: text } }));
const press = async (name: string) => {
  const button = find((n) => n.nodeName === 'BUTTON' && words(n).startsWith(name));
  assert.ok(!button.disabled, `${name} is off`);
  flushSync(() => button.onClick!());
  await settle();
};
const saveMark = () => find((n, p) => n.nodeName === 'BUTTON' && words(n) === 'save' && !p['aria-pressed'])['aria-label'];
const puts = () => held.filter((asked) => asked.what.startsWith('PUT'));
const others = (id: string, change: Partial<Post>) => Object.assign(posts[id]!, change, { updated_at: stamp() });
const visit = async (path: string) => {
  flushSync(() => go(path));
  await settle();
};
async function answerAll(newestFirst = false) {
  for (let i = 0; i < 20; i++) {
    const asked = newestFirst ? held.at(-1) : held[0];
    if (!asked) return;
    await asked.answer();
    await later(1500);
  }
  assert.fail('never stops asking');
}

async function start(name: string) {
  user = name;
  top = nodeOf('div');
  root = createRoot(top as unknown as Element);
  flushSync(() => root.render(createElement(App)));
  await settle();
}

const byId = (id: string) => find((_, p) => p.id === id);

async function logIn(name: string) {
  flushSync(() => byId('login-username').onChange!({ target: { value: name } }));
  flushSync(() => byId('login-password').onChange!({ target: { value: 'word' } }));
  flushSync(() => (byId('login').onSubmit as (e: unknown) => void)({ preventDefault: nothing }));
  await settle();
}

beforeEach(async () => {
  posts = { a: post('a', 'first'), b: post('b', 'other') };
  held = [];
  log = [];
  holding = /^$/;
  globalThis.location.pathname = '/blog';
  await start('ann');
  await press('a');
  holding = /^PUT/;
});

afterEach(async () => {
  holding = /^$/;
  while (held.length > 0) await held[0]!.answer();
  user = null;
  flushSync(() => root.unmount());
  await later(100_000);
});

test('a slow first save never lands on top of the newest text', async () => {
  type('first one');
  await later(1500);
  type('first one and two');
  await later(1500);
  await answerAll(true);
  assert.equal(posts.a!.body_md, 'first one and two');
  assert.equal(shown(), 'first one and two');
});

test('one post is never saved twice at the same time', async () => {
  for (const text of ['1', '12', '123', '1234']) {
    type(text);
    await later(1500);
    assert.equal(puts().length, 1);
  }
  await puts()[0]!.answer();
  assert.deepEqual(puts().map((asked) => asked.body.body_md), ['1234']);
  await answerAll();
  assert.equal(posts.a!.body_md, '1234');
  assert.equal(log.filter((what) => what.startsWith('PUT')).length, 2);
});

test('the newest text goes out after a save that failed, with no error shown', async () => {
  type('one');
  await later(1500);
  type('one two');
  await later(1500);
  await puts()[0]!.answer(false);
  assert.equal(seen['blog-note']!.open, false);
  await answerAll();
  assert.equal(posts.a!.body_md, 'one two');
});

test('the newest text goes out after a save that never answered', async () => {
  type('one');
  await later(1500);
  type('one two');
  await later(1500);
  await later(60_000);
  assert.deepEqual(puts().map((asked) => asked.body.body_md), ['one two']);
  await answerAll();
  assert.equal(posts.a!.body_md, 'one two');
});

test('a failed save says so and keeps the text', async () => {
  type('one');
  await later(1500);
  await puts()[0]!.answer(false);
  assert.deepEqual([seen['blog-note']!.open, seen['blog-note']!.text, saveMark(), shown()], [true, 'server is down', 'save failed', 'one']);
});

for (const [what, said] of [['a web page', '<!doctype html><h1>sign in</h1>'], ['nothing', '']] as const) {
  test(`a save answered by ${what} is a failed save and keeps the text`, async () => {
    type('one');
    await later(1500);
    await puts()[0]!.answerWith(said);
    assert.deepEqual([seen['blog-note']!.open, seen['blog-note']!.text, saveMark(), shown()], [true, 'admin is not answering', 'save failed', 'one']);
    await press('save');
    await answerAll();
    assert.equal(posts.a!.body_md, 'one');
  });

  test(`a delete answered by ${what} keeps the post`, async () => {
    holding = /^DELETE/;
    await press('delete');
    flushSync(() => seen['blog-drop']!.onYes());
    await settle();
    await held[0]!.answerWith(said);
    assert.deepEqual([seen['blog-note']!.open, seen['blog-note']!.text, shown()], [true, 'admin is not answering', 'first']);
  });
}

test('text typed during a save is kept when another post is opened', async () => {
  type('one');
  await later(1500);
  type('one two');
  await press('b');
  await answerAll(true);
  assert.equal(posts.a!.body_md, 'one two');
  assert.deepEqual([posts.b!.body_md, shown()], ['other', 'other']);
});

test('text typed during a save is kept when the blog is left', async () => {
  type('one');
  await later(1500);
  type('one two');
  await visit('/users');
  await answerAll(true);
  assert.equal(posts.a!.body_md, 'one two');
});

for (const event of ['pagehide', 'visibilitychange']) {
  test(`${event} sends the newest text at once and drops the older save`, async () => {
    type('one');
    await later(1500);
    type('one two');
    doc.visibilityState = 'hidden';
    tell(event);
    doc.visibilityState = 'visible';
    assert.deepEqual(puts().map((asked) => [asked.body.body_md, asked.keepalive]), [['one two', true]]);
    tell(event);
    await answerAll();
    assert.equal(posts.a!.body_md, 'one two');
    assert.equal(seen['blog-note']!.open, false);
  });
}

test('a text too long to outlive the page is still sent when the page closes', async () => {
  const long = 'é'.repeat(40_000);
  type(long);
  tell('pagehide');
  assert.deepEqual(puts().map((asked) => [asked.body.body_md === long, asked.keepalive]), [[true, false]]);
});

test('publishing waits for the newest text', async () => {
  type('one');
  await later(1500);
  type('one two');
  await press('publish');
  assert.equal(log.some((what) => what.endsWith('/publish')), false);
  await answerAll();
  assert.equal(posts.a!.body_md, 'one two');
  assert.ok(posts.a!.published_at);
  assert.deepEqual(log.filter((what) => /^PUT|publish$/.test(what)), ['PUT /api/blog/posts/a', 'PUT /api/blog/posts/a', 'POST /api/blog/posts/a/publish']);
});

test('nothing old is published when the newest text could not be saved', async () => {
  type('one');
  await press('publish');
  await puts()[0]!.answer(false);
  assert.equal(posts.a!.published_at, null);
  assert.equal(seen['blog-note']!.text, 'server is down');
  assert.equal(shown(), 'one');
});

test('a post opened after someone else saved it shows their text', async () => {
  await press('b');
  others('a', { body_md: 'first plus a paragraph', title: 'theirs' });
  await press('a');
  assert.deepEqual([shown(), shown('title')], ['first plus a paragraph', 'theirs']);
  type(`${shown()}!`);
  await later(1500);
  await answerAll();
  assert.equal(posts.a!.body_md, 'first plus a paragraph!');
});

test('what is typed before the post is read again stays, the rest follows', async () => {
  await press('b');
  others('a', { body_md: 'first plus a paragraph' });
  holding = /^(PUT|GET .*posts\/a)/;
  await press('a');
  type('mine', 'title');
  await later(1500);
  assert.equal(puts().length, 0);
  await held[0]!.answer();
  assert.deepEqual([shown('title'), shown()], ['mine', 'first plus a paragraph']);
  await answerAll();
  assert.deepEqual([posts.a!.title, posts.a!.body_md], ['mine', 'first plus a paragraph']);
});

test('a post that cannot be read again is still edited and saved', async () => {
  await press('b');
  holding = /^(PUT|GET .*posts\/a)/;
  await press('a');
  type('one');
  await later(1500);
  await later(10_000);
  assert.deepEqual(puts().map((asked) => asked.body.body_md), ['one']);
  assert.equal(seen['blog-note']!.open, false);
});

test('a post opened again during its own save shows what was typed', async () => {
  type('one');
  await press('b');
  await press('a');
  assert.equal(shown(), 'one');
  type('one two');
  await answerAll();
  assert.deepEqual([shown(), posts.a!.body_md], ['one two', 'one two']);
});

test('text that failed to save is back when the post is opened again, and is sent', async () => {
  type('one');
  await press('b');
  await puts()[0]!.answer(false);
  assert.equal(posts.a!.body_md, 'first');
  await press('a');
  assert.equal(shown(), 'one');
  await answerAll();
  assert.equal(posts.a!.body_md, 'one');
});

test('old text that failed to save never goes over newer text by itself', async () => {
  type('one');
  await press('b');
  await puts()[0]!.answer(false);
  others('a', { body_md: 'theirs' });
  await press('a');
  assert.deepEqual([shown(), saveMark(), puts().length], ['one', 'save failed', 0]);
  tell('pagehide');
  await press('b');
  assert.deepEqual([posts.a!.body_md, puts().length], ['theirs', 0]);
});

test('text typed while a draft is being made is kept when the draft is left', async () => {
  await press('new post');
  type('fresh', 'title');
  type('one');
  holding = /^(PUT|POST .*posts$)/;
  await press('create');
  type('one two');
  await press('b');
  await answerAll();
  assert.equal(posts.made!.body_md, 'one two');
  assert.equal(shown(), 'other');
});

test('a delete that failed keeps the text and saves it', async () => {
  type('one');
  await press('delete');
  holding = /^(PUT|DELETE)/;
  flushSync(() => seen['blog-drop']!.onYes());
  await held[0]!.answer(false);
  assert.equal(seen['blog-note']!.text, 'server is down');
  await later(1500);
  await answerAll();
  assert.equal(posts.a!.body_md, 'one');
});

test('a deleted post is not saved again', async () => {
  type('one');
  await later(1500);
  await press('delete');
  flushSync(() => seen['blog-drop']!.onYes());
  await later(3000);
  assert.deepEqual([posts.a, held.length], [undefined, 0]);
});

test('a live post keeps its link until the change is agreed', async () => {
  await press('publish');
  type('moved', 'slug');
  type('one');
  await later(1500);
  await answerAll();
  assert.deepEqual([posts.a!.slug, posts.a!.body_md, shown('slug')], ['a', 'one', 'moved']);
  await press('save');
  assert.equal(seen['blog-relink']!.open, true);
  flushSync(() => seen['blog-relink']!.onYes());
  await answerAll();
  assert.deepEqual([posts.a!.slug, seen['blog-relink']!.open], ['moved', false]);
});

test('signing out sends the newest text first', async () => {
  type('one');
  await later(1500);
  type('one two');
  seen.shell.onOut();
  await settle();
  assert.equal(user, 'ann');
  await answerAll();
  assert.deepEqual([posts.a!.body_md, user], ['one two', null]);
});

test('signing out does not wait for a server that never answers', async () => {
  type('one');
  seen.shell.onOut();
  await settle();
  await later(5000);
  assert.equal(user, null);
});

for (const next of ['ann', 'bob']) {
  test(`after a session ends, ${next === 'ann' ? 'the same account finds its text again' : 'another account never sees or sends it'}`, async () => {
    type('one');
    await later(1500);
    type('one two');
    user = null;
    await puts()[0]!.answer(false, 403);
    await later(1500);
    assert.equal(puts().length, 0);
    await logIn(next);
    await later(3000);
    await press('a');
    assert.equal(shown(), next === 'ann' ? 'one two' : 'first');
    await answerAll();
    assert.equal(posts.a!.body_md, next === 'ann' ? 'one two' : 'first');
  });
}

test('a save still running when the account changes sends nothing as the next account', async () => {
  type('one');
  await later(1500);
  type('one two');
  await later(1500);
  seen.shell.onOut();
  await later(5000);
  await logIn('bob');
  await later(3000);
  assert.deepEqual(held.filter((asked) => asked.who === 'bob'), []);
  assert.equal(held.length, 0);
  await press('a');
  assert.equal(shown(), 'first');
});

test('an account that changed in another tab gets a clean editor', async () => {
  type('one');
  await later(1500);
  user = 'bob';
  await puts()[0]!.answer(false, 403);
  await later(3000);
  assert.equal(all().some((node) => node.nodeName === 'TEXTAREA'), false);
  await press('a');
  assert.equal(shown(), 'first');
  type('by bob');
  await later(1500);
  await answerAll();
  assert.equal(posts.a!.body_md, 'by bob');
});
