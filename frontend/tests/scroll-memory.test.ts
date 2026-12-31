import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const page = { scrollY: 0, max: 5000 };
const frames: (() => void)[] = [];
Object.assign(globalThis, {
  window: {
    get scrollY() {
      return page.scrollY;
    },
    scrollTo: ({ top }: { top: number }) => {
      page.scrollY = Math.max(0, Math.min(top, page.max));
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  },
  requestAnimationFrame: (fn: () => void) => frames.push(fn),
  cancelAnimationFrame: () => {}
});

const { freshTop, keepsNoTop, keptTop, landScroll, noteScroll, pageOf, topFor } = await import('../src/infra/scroll-memory.ts');

const at = (pathname: string, key: string, hash = '') => ({ pathname, search: '', hash, state: null, key });
const none = () => undefined;

function tick(limit = 1000) {
  while (frames.length && limit-- > 0) frames.shift()?.();
}

test('a group is one page across its channels', () => {
  assert.equal(pageOf('/groups/art'), '/groups/art');
  assert.equal(pageOf('/groups/art/general'), '/groups/art');
  assert.equal(pageOf('/'), '/');
});

test('a fresh group lands at its room and every other page at the top', () => {
  assert.equal(freshTop('/groups/art'), 'mark');
  assert.equal(freshTop('/groups/art/memes'), 'mark');
  assert.equal(freshTop('/'), 0);
  assert.equal(freshTop('/groups'), 0);
  assert.equal(freshTop('/board/tech'), 'mark');
  assert.equal(freshTop('/board/tech/archive'), 'mark');
  assert.equal(freshTop('/board/tech/linux-fan-curve-k3x9q2'), 0);
});

test('a push lands fresh: a group at its room, home at the top', () => {
  assert.equal(topFor(at('/', 'a'), at('/groups/art', 'b'), 'PUSH', none), 'mark');
  assert.equal(topFor(at('/groups/art', 'a'), at('/groups/cozy', 'b'), 'PUSH', () => 900), 'mark');
  assert.equal(topFor(at('/groups/art', 'b'), at('/', 'c'), 'PUSH', () => 900), 0);
});

test('a pop goes back to where that entry was left, or lands fresh', () => {
  assert.equal(
    topFor(at('/groups/art', 'b'), at('/', 'a'), 'POP', (key) => (key === 'a' ? 1500 : undefined)),
    1500
  );
  assert.equal(topFor(at('/groups/art', 'b'), at('/', 'a'), 'POP', none), 0);
  assert.equal(topFor(at('/', 'a'), at('/groups/art', 'b'), 'POP', none), 'mark');
  assert.equal(topFor(null, at('/groups/art', 'b'), 'POP', none), 'mark');
  assert.equal(topFor(null, at('/groups/art', 'b'), 'POP', () => 0), 'mark');
  assert.equal(topFor(null, at('/groups/art/memes', 'b'), 'PUSH', () => 1200), 'mark');
  assert.equal(topFor(null, at('/', 'a'), 'POP', () => 1500), 1500);
  assert.equal(topFor(null, at('/people', 'a'), 'POP', none), 0);
});

test('channels, replaces and hashes leave the scroll alone', () => {
  assert.equal(topFor(at('/groups/art', 'a'), at('/groups/art/general', 'b'), 'PUSH', none), null);
  assert.equal(topFor(at('/groups/Art', 'a'), at('/groups/art', 'b'), 'REPLACE', none), null);
  assert.equal(topFor(at('/', 'a'), at('/people', 'b', '#x'), 'PUSH', none), null);
  assert.equal(topFor(at('/', 'a'), at('/news', 'b', '#one'), 'PUSH', none), null);
  assert.equal(topFor(at('/', 'a'), at('/news/one', 'b'), 'PUSH', none), null);
  assert.equal(topFor(null, at('/news/one', 'b'), 'POP', () => 900), null);
  assert.equal(topFor(at('/', 'a'), at('/news', 'b'), 'POP', () => 900), 900);
});

test('home to a group and back: the group lands at its room once the room is final, home at the top', () => {
  page.scrollY = 40;
  noteScroll(at('/', 'home'), 'POP');
  landScroll('home');
  assert.equal(page.scrollY, 40, 'the first page settles for a frame before it is scrolled');
  tick();
  assert.equal(page.scrollY, 0);
  page.scrollY = 1500;

  const marks: ({ y: number; final: boolean } | null)[] = [null, null, { y: 308, final: false }, { y: 308, final: false }, { y: 329, final: true }];
  let frame = 0;
  const seen: number[] = [];
  noteScroll(at('/groups/art', 'group'), 'PUSH');
  landScroll('group', () => {
    const mark = marks[Math.min(frame++, marks.length - 1)];
    seen.push(page.scrollY);
    return mark;
  });
  tick();
  assert.equal(page.scrollY, 329);
  assert.deepEqual(seen.slice(0, 3), [1500, 1500, 1500]);
  assert.equal(frames.length, 0);

  noteScroll(at('/', 'home2'), 'PUSH');
  landScroll('home2');
  tick();
  assert.equal(page.scrollY, 0);

  noteScroll(at('/groups/art', 'group'), 'POP');
  landScroll('group', () => ({ y: 329, final: true }));
  tick();
  assert.equal(page.scrollY, 329);

  page.scrollY = 0;
  noteScroll(at('/', 'home2'), 'POP');
  landScroll('home2');
  noteScroll(at('/groups/art', 'group'), 'POP');
  landScroll('group', () => ({ y: 329, final: true }));
  tick();
  assert.equal(page.scrollY, 0);
});

test('back to a page left lower comes back there once it is tall enough', () => {
  noteScroll(at('/people', 'people'), 'PUSH');
  landScroll('people');
  tick();
  page.scrollY = 1200;
  noteScroll(at('/', 'home3'), 'PUSH');
  landScroll('home3');
  page.scrollY = 700;
  noteScroll(at('/people', 'people'), 'POP');
  page.max = 0;
  landScroll('people');
  assert.equal(page.scrollY, 0);
  page.max = 5000;
  tick();
  assert.equal(page.scrollY, 1200);
});

test('a step to the entry the page is already on keeps the place it is about to return to', () => {
  page.max = 5000;
  noteScroll(at('/people', 'long'), 'PUSH');
  landScroll('long');
  tick();
  page.scrollY = 900;
  noteScroll(at('/news', 'news'), 'PUSH');
  landScroll('news');
  tick();
  assert.equal(page.scrollY, 0);
  noteScroll(at('/people', 'long'), 'POP');
  noteScroll(at('/people', 'long'), 'POP');
  landScroll('long');
  tick();
  assert.equal(page.scrollY, 900);
});

test('a step to the same entry after the page has landed does not move it again', () => {
  page.scrollY = 1400;
  noteScroll(at('/people', 'long'), 'POP');
  landScroll('long');
  tick();
  assert.equal(page.scrollY, 1400);
});

test('a page without a mark is waited for without drawing frames, and landed once the mark comes', () => {
  let tell: () => void = () => undefined;
  let on = false;
  const host = globalThis as unknown as Record<string, unknown>;
  host.document ??= {};
  host.MutationObserver = class {
    constructor(run: () => void) {
      tell = run;
    }
    observe() {
      on = true;
    }
    disconnect() {
      on = false;
    }
  };
  let mark: { y: number; final: boolean } | null = null;
  try {
    frames.length = 0;
    page.scrollY = 900;
    noteScroll(at('/board/tech', 'marks') as never, 'PUSH');
    landScroll('marks', () => mark);
    assert.equal(frames.length, 0);
    assert.ok(on);
    tell();
    assert.equal(frames.length, 0);
    mark = { y: 120, final: true };
    tell();
    assert.ok(!on);
    assert.equal(frames.length, 1);
    tick();
    assert.equal(page.scrollY, 120);
    assert.equal(frames.length, 0);
  } finally {
    Reflect.deleteProperty(host, 'MutationObserver');
  }
});

test('a page that still waits for its list writes no place, and the first address of a tab has none', () => {
  page.scrollY = 0;
  noteScroll(at('/news', 'linked', '#one'), 'PUSH');
  keepsNoTop('linked');
  page.scrollY = 300;
  noteScroll(at('/people', 'after'), 'PUSH');
  assert.equal(keptTop('linked'), undefined);
  keepsNoTop(null);
  noteScroll(at('/news', 'linked', '#one'), 'POP');
  page.scrollY = 640;
  noteScroll(at('/news', 'default'), 'PUSH');
  assert.equal(keptTop('linked'), 640);
  noteScroll(at('/people', 'last'), 'PUSH');
  assert.equal(keptTop('default'), undefined);
});
