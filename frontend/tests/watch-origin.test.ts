import assert from 'node:assert/strict';
import { test } from 'node:test';

import { trailFor } from '../src/infra/watch-origin.ts';

const at = (pathname: string, key: string) => ({ pathname, search: '', hash: '', state: null, key });

test('a stream opened from a page goes back to that page', () => {
  assert.deepEqual(
    trailFor(at('/active', 'a'), at('/watch/x', 'b'), 'PUSH', () => undefined),
    { origin: '/active', depth: 1 }
  );
  assert.deepEqual(
    trailFor(at('/groups/art', 'a'), at('/watch/x', 'b'), 'PUSH', () => undefined),
    { origin: '/groups/art', depth: 1 }
  );
});

test('stream to stream keeps the first origin and counts the steps', () => {
  const known = (key: string) => (key === 'b' ? { origin: '/active', depth: 1 } : undefined);
  assert.deepEqual(trailFor(at('/watch/x', 'b'), at('/watch/y', 'c'), 'PUSH', known), { origin: '/active', depth: 2 });
  assert.deepEqual(trailFor(at('/watch/x', 'b'), at('/watch/z', 'c'), 'REPLACE', known), { origin: '/active', depth: 1 });
});

test('a direct load, a pop or a page that is not a stream has no trail', () => {
  assert.equal(
    trailFor(null, at('/watch/x', 'b'), 'PUSH', () => undefined),
    null
  );
  assert.equal(
    trailFor(at('/', 'a'), at('/watch/x', 'b'), 'POP', () => undefined),
    null
  );
  assert.equal(
    trailFor(at('/', 'a'), at('/active', 'b'), 'PUSH', () => undefined),
    null
  );
  assert.equal(
    trailFor(at('/watch/x', 'b'), at('/watch/y', 'c'), 'PUSH', () => undefined),
    null
  );
});
