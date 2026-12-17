import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accessKey, goneNow } from '../src/infra/media-gone.ts';

const before = accessKey('bunni', ['art']);
const joined = accessKey('bunni', ['art', 'memes']);

test('a members only picture unlocks once you join, with no reload', () => {
  const mark = { why: 'members only' as const, access: before };
  assert.equal(goneNow(mark, before), 'members only');
  assert.equal(goneNow(mark, joined), null);
});

test('a members only picture unlocks once you log in', () => {
  const mark = { why: 'members only' as const, access: accessKey(null, []) };
  assert.equal(goneNow(mark, accessKey('bunni', [])), null);
});

test('removed and hidden media stay gone after a join', () => {
  assert.equal(goneNow({ why: 'removed', access: before }, joined), 'removed');
  assert.equal(goneNow({ why: 'hidden', access: before }, joined), 'hidden');
});

test('nothing marked is never gone', () => {
  assert.equal(goneNow(null, joined), null);
  assert.equal(goneNow(undefined, joined), null);
});

test('the access key changes on join, leave and login but not on order or repeats', () => {
  assert.notEqual(before, joined);
  assert.equal(accessKey('bunni', ['memes', 'art', 'art']), joined);
  assert.notEqual(accessKey('bunni', ['art']), accessKey('mochi', ['art']));
  assert.notEqual(accessKey(null, []), accessKey('bunni', []));
  assert.notEqual(joined, accessKey('bunni', ['memes']));
});
