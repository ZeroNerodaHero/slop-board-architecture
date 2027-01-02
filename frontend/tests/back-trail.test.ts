import assert from 'node:assert/strict';
import { test } from 'node:test';

import { backWords, pageTrailFor, phoneBackLabel, trailFor } from '../src/infra/back-trail.ts';

const at = (pathname: string, key: string) => ({ pathname, search: '', hash: '', state: null, key });

test('a thread opened from a page goes back to that page', () => {
  assert.deepEqual(
    trailFor(at('/', 'a'), at('/board/meta/hello', 'b'), 'PUSH', () => undefined),
    { origin: '/', depth: 1 }
  );
  assert.deepEqual(
    trailFor(at('/board/meta', 'a'), at('/board/meta/hello', 'b'), 'PUSH', () => undefined),
    { origin: '/board/meta', depth: 1 }
  );
  assert.equal(trailFor(null, at('/board/meta/hello', 'b'), 'PUSH', () => undefined), null);
  assert.equal(trailFor(at('/', 'a'), at('/board/meta/archive', 'b'), 'PUSH', () => undefined), null);
});

test('thread to thread keeps the first origin and counts the steps', () => {
  const known = (key: string) => (key === 'b' ? { origin: '/', depth: 1 } : undefined);
  assert.deepEqual(trailFor(at('/board/meta/hello', 'b'), at('/board/meta/world', 'c'), 'PUSH', known), { origin: '/', depth: 2 });
  assert.deepEqual(trailFor(at('/board/meta/hello', 'b'), at('/board/meta/world', 'c'), 'REPLACE', known), { origin: '/', depth: 1 });
});

test('a pop or a page that is not a thread has no trail', () => {
  assert.equal(trailFor(at('/', 'a'), at('/board/meta/hello', 'b'), 'POP', () => undefined), null);
  assert.equal(trailFor(at('/', 'a'), at('/groups', 'b'), 'PUSH', () => undefined), null);
});

test('a profile goes back to the page it was opened from, a thread included', () => {
  const known = () => ({ origin: '/', depth: 3 });
  assert.deepEqual(trailFor(at('/board/meta/hello', 'b'), at('/profile/ann', 'c'), 'PUSH', known), { origin: '/board/meta/hello', depth: 1 });
  assert.deepEqual(trailFor(at('/profile/ann', 'c'), at('/board/meta/hello', 'd'), 'PUSH', known), { origin: '/profile/ann', depth: 1 });
  assert.equal(trailFor(null, at('/profile/ann', 'c'), 'PUSH', known), null);
});

test('the phone back control names the page it goes to', () => {
  const words = { '/': 'bulletin', '/?view=boards': 'boards', '/?view=groups': 'groups', '/?view=profile': 'profile', '/board/tech': '/tech/', '/board/tech/archive': 'archive', '/board/tech/hello': 'thread', '/groups/slop': 'group', '/profile/ann': 'ann' };
  for (const [path, word] of Object.entries(words)) assert.equal(phoneBackLabel(path), word, path);
});

test('a group keeps the page before the first group and counts the steps', () => {
  const known = (key: string) => (key === 'b' ? { origin: '/board/meta', depth: 1 } : undefined);
  const none = () => undefined;
  assert.deepEqual(pageTrailFor(at('/board/meta', 'a'), at('/groups/club', 'b'), 'PUSH', none), { origin: '/board/meta', depth: 1 });
  assert.deepEqual(pageTrailFor(at('/groups/club', 'b'), at('/groups/club/side', 'c'), 'PUSH', known), { origin: '/board/meta', depth: 2 });
  assert.deepEqual(pageTrailFor(at('/groups/club', 'b'), at('/groups/other', 'c'), 'PUSH', known, true), { origin: '/board/meta', depth: 3 });
  assert.deepEqual(pageTrailFor(at('/groups/club', 'b'), at('/groups/new', 'c'), 'REPLACE', known), { origin: '/board/meta', depth: 1 });
  assert.deepEqual(pageTrailFor(at('/groups', 'b'), at('/groups/club', 'c'), 'PUSH', known), { origin: '/groups', depth: 1 });
  assert.equal(pageTrailFor(at('/groups/club', 'a'), at('/groups/club/side', 'c'), 'PUSH', known), null);
  assert.equal(pageTrailFor(at('/board/meta', 'a'), at('/groups/club', 'b'), 'POP', none), null);
  assert.equal(pageTrailFor(null, at('/groups/club', 'b'), 'PUSH', none), null);
});

test('the home, threads, boards and profiles are not given a second trail', () => {
  for (const path of ['/', '/board/meta', '/board/meta/hello', '/board/meta/archive', '/profile/ann']) assert.equal(pageTrailFor(at('/groups/club', 'a'), at(path, 'b'), 'PUSH', () => undefined), null, path);
});

test('the words of the arrow say where it goes', () => {
  assert.equal(backWords(phoneBackLabel('/board/tech')), 'back to /tech/');
  assert.equal(backWords(phoneBackLabel('/groups/slop/side')), 'back to group');
  assert.equal(backWords(phoneBackLabel('/link')), 'back to last page');
});

test('a profile opened again from itself keeps the page before it', () => {
  const known = () => ({ origin: '/board/meta/hello', depth: 1 });
  assert.deepEqual(trailFor(at('/profile/ann', 'b'), at('/profile/ann', 'c'), 'PUSH', known), { origin: '/board/meta/hello', depth: 2 });
  assert.equal(trailFor(at('/profile/ann', 'b'), at('/profile/ann', 'c'), 'PUSH', () => undefined), null);
});
