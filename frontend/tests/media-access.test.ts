import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accessKey, goneNow } from '../src/infra/media-gone.ts';

const before = accessKey('bunni', ['art']);
const joined = accessKey('bunni', ['art', 'memes']);

for (const why of ['closed', 'banned', 'nsfw'] as const) {
  test(`a ${why} picture is asked for again once you join, with no reload`, () => {
    const mark = { why, access: before };
    assert.equal(goneNow(mark, before), why);
    assert.equal(goneNow(mark, joined), null);
  });

  test(`a ${why} picture is asked for again once you log in`, () => {
    const mark = { why, access: accessKey(null, []) };
    assert.equal(goneNow(mark, accessKey('bunni', [])), null);
  });
}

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
