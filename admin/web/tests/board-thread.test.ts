import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

type Entry = { path: string; state: unknown };

let entries: Entry[] = [];
let at = 0;
let scrolls = 0;
let heard = new Map<string, Set<{ fn: (e: Event) => void; once: boolean }>>();

const tell = (e: Event) => {
  for (const l of [...(heard.get(e.type) ?? [])]) {
    if (l.once) heard.get(e.type)!.delete(l);
    l.fn(e);
  }
};

const travel = (by: number) => {
  at = Math.max(0, Math.min(entries.length - 1, at + by));
  tell(new Event('popstate'));
};

let backs = 0;

Object.assign(globalThis, {
  window: globalThis,
  scrollTo: () => scrolls++,
  addEventListener: (name: string, fn: (e: Event) => void, how?: { once?: boolean }) => {
    if (!heard.has(name)) heard.set(name, new Set());
    heard.get(name)!.add({ fn, once: Boolean(how?.once) });
  },
  dispatchEvent: tell,
  location: {
    get pathname() {
      return entries[at].path;
    }
  },
  history: {
    get state() {
      return entries[at].state;
    },
    pushState: (state: unknown, _: string, path: string) => {
      entries = [...entries.slice(0, at + 1), { path, state }];
      at++;
    },
    replaceState: (state: unknown, _: string, path: string) => (entries[at] = { path, state }),
    back: () => backs++
  }
});

const { go, leaveThread, linkClick, openThread, routeOf } = await import('../src/nav.ts');

const arrive = () => {
  while (backs) {
    backs--;
    travel(-1);
  }
};

const paths = () => entries.slice(0, at + 1).map((e) => e.path);

beforeEach(() => {
  entries = [{ path: '/boards', state: null }];
  at = 0;
  scrolls = 0;
  backs = 0;
  heard = new Map();
});

test('several threads in a row are one step over the settings', () => {
  go('/boards/random');
  for (const t of ['a-1', 'b-2', 'c-3']) openThread('random', t, true);
  assert.deepEqual(paths(), ['/boards', '/boards/random', '/boards/random/c-3']);
  travel(-1);
  assert.deepEqual(routeOf(location.pathname), { kind: 'board', slug: 'random' });
});

test('closing goes back to the settings and leaves no step behind', () => {
  go('/boards/random');
  for (let i = 0; i < 3; i++) {
    openThread('random', `t-${i}`, true);
    leaveThread('random');
    arrive();
  }
  assert.deepEqual(paths(), ['/boards', '/boards/random']);
});

test('closing twice before the browser went back goes back once', () => {
  go('/boards/random');
  openThread('random', 'a-1', true);
  leaveThread('random');
  leaveThread('random');
  arrive();
  assert.deepEqual(paths(), ['/boards', '/boards/random']);
});

test('a thread opened by its link closes to the settings, and back goes where the link was', () => {
  go('/boards/random/a-1');
  openThread('random', 'b-2', true);
  leaveThread('random');
  assert.equal(backs, 0);
  assert.deepEqual(paths(), ['/boards', '/boards/random']);
});

test('the page keeps its scroll place beside the panel, and starts at the top over the full width', () => {
  go('/boards/random');
  scrolls = 0;
  openThread('random', 'a-1', true);
  assert.equal(scrolls, 0);
  openThread('random', 'b-2', false);
  assert.equal(scrolls, 1);
});

test('the open thread pressed again changes nothing', () => {
  go('/boards/random');
  openThread('random', 'a b', true);
  const before = entries;
  openThread('random', 'a%20b', true);
  openThread('random', 'a b', true);
  assert.equal(before[at].path, '/boards/random/a%20b');
  assert.equal(at, 2);
});

test('a link with a modifier key is left to the browser', () => {
  let opened = 0;
  const click = linkClick('/boards/random/a-1', () => opened++);
  const press = (keys: object) => click({ button: 0, preventDefault: () => undefined, ...keys } as never);
  press({ metaKey: true });
  press({ ctrlKey: true });
  press({ button: 1 });
  assert.equal(opened, 0);
  press({});
  assert.equal(opened, 1);
});

test('news, bans and uploads have addresses of their own', () => {
  for (const kind of ['news', 'bans', 'uploads']) {
    assert.deepEqual(routeOf(`/${kind}`), { kind });
    assert.deepEqual(routeOf(`/${kind}/`), { kind });
    assert.deepEqual(routeOf(`/${kind}/more`), { kind: 'overview' });
    assert.deepEqual(routeOf(`/boards/${kind}`), { kind: 'board', slug: kind });
  }
});
