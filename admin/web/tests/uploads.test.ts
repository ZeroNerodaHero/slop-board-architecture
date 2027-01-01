import assert from 'node:assert/strict';
import { test } from 'node:test';

import { size } from '../src/audit-words.ts';
import { postOf, postPath, routeOf } from '../src/nav.ts';

test('a size is told in KB and MB, and not at all when nobody knows it', () => {
  const told = (bytes: number | null | undefined) => size(bytes);
  assert.deepEqual([null, undefined, 0].map(told), ['', '', '']);
  assert.deepEqual([1, 900, 245_760, 1_048_063].map(told), ['1 KB', '1 KB', '240 KB', '1023 KB']);
  assert.deepEqual([1_048_064, 1_258_291, 10_400_000, 10_450_000, 52_428_800].map(told), ['1.0 MB', '1.2 MB', '9.9 MB', '10 MB', '50 MB']);
});

test('the address of a post is the address of its thread with the number', () => {
  const at = new URL(postPath('soc', 'made up', 47), 'https://admin.example');
  assert.deepEqual(routeOf(at.pathname), { kind: 'thread', slug: 'soc', thread: 'made up' });
  assert.equal(postOf(at.hash), 47);
  for (const hash of ['', '#', '#x', '#47x', `#${'9'.repeat(16)}`]) assert.equal(postOf(hash), null);
});
