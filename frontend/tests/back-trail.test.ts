import assert from 'node:assert/strict';
import { test } from 'node:test';

import { phoneBackLabel, trailFor } from '../src/infra/back-trail.ts';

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
