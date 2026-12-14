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

const { landScroll, noteScroll, pageOf, topFor } = await import('../src/infra/scroll-memory.ts');

const at = (pathname: string, key: string, hash = '') => ({ pathname, search: '', hash, state: null, key });
const none = () => undefined;

function tick() {
  while (frames.length) frames.shift()?.();
}

test('a group is one page across its channels', () => {
  assert.equal(pageOf('/groups/art'), '/groups/art');
  assert.equal(pageOf('/groups/art/general'), '/groups/art');
  assert.equal(pageOf('/'), '/');
});

test('a push to another page starts at the top', () => {
  assert.equal(topFor(at('/', 'a'), at('/groups/art', 'b'), 'PUSH', none), 0);
  assert.equal(
    topFor(at('/groups/art', 'b'), at('/', 'c'), 'PUSH', () => 900),
    0
  );
});

test('a pop goes back to where that entry was left', () => {
  assert.equal(
    topFor(at('/groups/art', 'b'), at('/', 'a'), 'POP', (key) => (key === 'a' ? 1500 : undefined)),
    1500
  );
  assert.equal(topFor(at('/groups/art', 'b'), at('/', 'a'), 'POP', none), 0);
});

test('channels, replaces and hashes leave the scroll alone', () => {
  assert.equal(topFor(at('/groups/art', 'a'), at('/groups/art/general', 'b'), 'PUSH', none), null);
  assert.equal(topFor(at('/groups/Art', 'a'), at('/groups/art', 'b'), 'REPLACE', none), null);
  assert.equal(topFor(at('/', 'a'), at('/people', 'b', '#x'), 'PUSH', none), null);
});

test('home to a group and back: the group opens at the top and home comes back where it was', () => {
  noteScroll(at('/', 'home'), 'POP');
  landScroll('home');
  page.scrollY = 1500;

  noteScroll(at('/groups/art', 'group'), 'PUSH');
  page.max = 400;
  landScroll('group');
  tick();
  assert.equal(page.scrollY, 0);

  page.scrollY = 250;
  noteScroll(at('/', 'home'), 'POP');
  page.max = 0;
  landScroll('home');
  assert.equal(page.scrollY, 0);
  page.max = 5000;
  tick();
  assert.equal(page.scrollY, 1500);

  noteScroll(at('/groups/art', 'group'), 'POP');
  landScroll('group');
  tick();
  assert.equal(page.scrollY, 250);
});
