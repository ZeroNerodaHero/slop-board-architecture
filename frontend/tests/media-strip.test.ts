import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stripSpot, stripTiles, type StripSpot, type Turn, turnShown } from '../src/infra/media-strip.ts';

const still = (at: number): StripSpot => ({ at, key: `k${at}`, place: 0, by: 0 });
const go = (from: number, to: number, count: number, loop: boolean, turn: Turn) => stripSpot(still(from), to, `k${to}`, count, loop, turn);
const shown = (at: number, count: number, loop: boolean, by: Turn = 0) => stripTiles(at, count, loop, by).map(({ offset, index }) => `${offset}:${index}`).join(' ');

test('a list that goes round shows the last one before the first', () => {
  assert.equal(shown(0, 3, true), '-1:2 0:0 1:1');
  assert.equal(shown(2, 3, true), '-1:1 0:2 1:0');
});

test('a list with ends leaves the place past an end empty', () => {
  assert.equal(shown(0, 40, false), '0:0 1:1');
  assert.equal(shown(39, 40, false), '-1:38 0:39');
  assert.equal(shown(0, 2, false), '0:0 1:1');
  assert.equal(shown(1, 2, false), '-1:0 0:1');
  assert.equal(shown(0, 1, false), '0:0');
});

test('two that go round show the other one once, on the right', () => {
  assert.equal(shown(0, 2, true), '0:0 1:1');
  assert.equal(shown(1, 2, true), '0:1 1:0');
});

test('a step moves the strip one place the way that was pressed', () => {
  assert.deepEqual(go(1, 2, 5, true, 1), { at: 2, key: 'k2', place: 1, by: 1 });
  assert.deepEqual(go(2, 1, 5, false, -1), { at: 1, key: 'k1', place: -1, by: -1 });
  assert.equal(go(4, 0, 5, true, 1).by, 1);
  assert.equal(go(0, 4, 5, true, -1).by, -1);
  assert.equal(go(0, 1, 2, true, -1).by, -1);
  assert.equal(go(1, 0, 2, true, 1).by, 1);
});

test('the one that leaves is a picture that was already on the strip', () => {
  assert.equal(shown(2, 5, false, 1), '-2:0 -1:1 0:2 1:3');
  assert.equal(shown(2, 5, false, -1), '-1:1 0:2 1:3 2:4');
  assert.equal(shown(1, 40, false, 1), '-1:0 0:1 1:2');
  assert.equal(shown(1, 2, true, 1), '-1:0 0:1 1:0');
  assert.equal(shown(1, 2, true, -1), '0:1 1:0 2:1');
});

test('once the slide is over only the open one and those beside it are left', () => {
  const during = (spot: StripSpot, count: number, loop: boolean) => shown(spot.at, count, loop, turnShown(spot, null));
  const after = (spot: StripSpot, count: number, loop: boolean) => shown(spot.at, count, loop, turnShown(spot, spot));
  const pair = go(0, 1, 2, true, 1);
  assert.equal(during(pair, 2, true), '-1:0 0:1 1:0');
  assert.equal(after(pair, 2, true), '0:1 1:0');
  assert.equal(after(go(1, 0, 2, true, -1), 2, true), '0:0 1:1');
  assert.equal(after(go(1, 2, 5, false, 1), 5, false), '-1:1 0:2 1:3');
  assert.equal(after(go(3, 2, 5, false, -1), 5, false), '-1:1 0:2 1:3');
});

test('a new step slides again after a rest', () => {
  const rested = go(0, 1, 2, true, 1);
  const next = stripSpot(rested, 0, 'k0', 2, true, 1);
  assert.equal(shown(next.at, 2, true, turnShown(next, rested)), '-1:1 0:0 1:1');
});

test('nothing moves when the list changes under the open picture', () => {
  const was = still(3);
  assert.equal(stripSpot(was, 3, 'k3', 9, false, 1), was);
  assert.deepEqual(stripSpot(was, 2, 'k3', 9, false, 1), { at: 2, key: 'k3', place: 0, by: 0 });
  assert.deepEqual(stripSpot(was, 3, 'k4', 9, false, 1), { at: 3, key: 'k4', place: 0, by: 0 });
});
