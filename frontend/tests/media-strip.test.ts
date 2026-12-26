import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GAP, placesIn, stripLeft, stripRow, stripSpot, type StripSpot, stripTiles, stripWindow, turnShown } from '../src/infra/media-strip.ts';

const PHONE = 274;
const DESK = 1332;
const rowOf = (room: number, count: number, loop = false, crowded = false) => stripRow(room, 56, count, crowded);
const seen = (room: number, at: number, count: number, loop = false) => {
  const view = stripWindow(at, count, loop, rowOf(room, count, loop));
  return stripTiles(at, count, loop, view, 0).filter((tile) => tile.seen);
};
const line = (room: number, at: number, count: number, loop = false) => seen(room, at, count, loop).map(({ index }) => (index === at ? `[${index + 1}]` : index + 1)).join(' ');
const still = (at: number): StripSpot => ({ at, key: `k${at}`, place: 0, by: 0 });

test('nine fit at 390 wide, never more than 21, and the number is odd', () => {
  assert.equal(placesIn(PHONE, 56), 9);
  assert.equal(placesIn(DESK, 56), 21);
  assert.equal(placesIn(5000, 56), 21);
  for (let room = 60; room < 1400; room += 7) assert.equal(placesIn(room, 56) % 2, 1);
});

test('the row never gets wider than its room', () => {
  for (let room = 140; room < 1400; room += 13)
    for (const count of [2, 3, 4, 7, 11, 50])
      for (const loop of [false, true]) assert.ok(rowOf(room, count, loop).frame <= room, `${count} in ${room}`);
});

test('the ring walks to the middle, then the pictures move, then it walks to the end', () => {
  assert.equal(line(PHONE, 0, 50), '[1] 2 3 4 5 6 7 8 9');
  assert.equal(line(PHONE, 4, 50), '1 2 3 4 [5] 6 7 8 9');
  assert.equal(line(PHONE, 5, 50), '2 3 4 5 [6] 7 8 9 10');
  assert.equal(line(PHONE, 45, 50), '42 43 44 45 [46] 47 48 49 50');
  assert.equal(line(PHONE, 46, 50), '42 43 44 45 46 [47] 48 49 50');
  assert.equal(line(PHONE, 49, 50), '42 43 44 45 46 47 48 49 [50]');
  assert.equal(line(DESK, 10, 50).split(' ').length, 21);
});

test('fewer pictures than places: all of them, in the middle', () => {
  assert.equal(line(PHONE, 0, 3), '[1] 2 3');
  const row = rowOf(PHONE, 3, false, true);
  const view = stripWindow(0, 3, false, row);
  const right = stripLeft(2, view, row) + row.wide;
  assert.ok(Math.abs(stripLeft(0, view, row) - 5 - (row.frame - right)) <= GAP + 3);
});

test('a list that goes round keeps the ring in the middle and shows none twice', () => {
  assert.equal(line(PHONE, 0, 12, true), '9 10 11 12 [1] 2 3 4 5');
  assert.equal(line(PHONE, 0, 3, true), '3 [1] 2');
  assert.equal(line(PHONE, 0, 2, true), '[1] 2');
  assert.equal(line(PHONE, 1, 2, true), '[2] 1');
  assert.equal(line(PHONE, 0, 4, true), '4 [1] 2 3');
  for (let count = 2; count < 30; count += 1)
    for (let at = 0; at < count; at += 1) {
      const all = seen(PHONE, at, count, true);
      assert.equal(new Set(all.map((tile) => tile.index)).size, all.length);
      const row = rowOf(PHONE, count, true);
      const off = row.frame / 2 - stripLeft(0, stripWindow(at, count, true, row), row) - row.big / 2;
      assert.equal(off, count < 9 && count % 2 === 0 ? (row.wide + GAP) / 2 : 0);
    }
});

test('no two tiles lie on each other and the open one has room for its ring', () => {
  for (const at of [0, 3, 25, 49]) {
    const row = rowOf(PHONE, 50);
    const view = stripWindow(at, 50, false, row);
    const tiles = seen(PHONE, at, 50);
    tiles.slice(1).forEach((tile, i) => {
      const was = tiles[i]!;
      const gap = stripLeft(tile.offset, view, row) - stripLeft(was.offset, view, row) - (was.offset === 0 ? row.big : row.wide);
      assert.equal(gap, tile.offset === 0 || was.offset === 0 ? GAP + 5 : GAP);
    });
  }
});

test('one tile more on each side is there, and the ones that leave go after the slide', () => {
  const view = stripWindow(25, 50, false, rowOf(PHONE, 50));
  const all = (by: number) => stripTiles(25, 50, false, view, by).map((tile) => tile.index);
  assert.deepEqual([all(0)[0], all(0).at(-1)], [20, 30]);
  assert.deepEqual([all(4)[0], all(4).at(-1)], [17, 30]);
  assert.deepEqual([all(-4)[0], all(-4).at(-1)], [20, 33]);
  const spot = stripSpot(still(21), 25, 'k25', 50, false, 4);
  assert.equal(turnShown(spot, null), 4);
  assert.equal(turnShown(spot, spot), 0);
});

test('a press several places away moves that many, round the end too', () => {
  assert.deepEqual(stripSpot(still(2), 6, 'k6', 50, false, 4), { at: 6, key: 'k6', place: 4, by: 4 });
  assert.equal(stripSpot(still(11), 1, 'k1', 12, true, 2).by, 2);
  assert.equal(stripSpot(still(0), 11, 'k11', 12, true, -1).by, -1);
  assert.equal(stripSpot(still(0), 1, 'k1', 2, true, -1).by, -1);
  assert.equal(stripSpot(still(1), 0, 'k0', 2, true, 1).by, 1);
});

test('nothing moves when the list changes under the open picture', () => {
  const was = still(3);
  assert.equal(stripSpot(was, 3, 'k3', 9, false, 1), was);
  assert.deepEqual(stripSpot(was, 2, 'k3', 9, false, 1), { at: 2, key: 'k3', place: 0, by: 0 });
  assert.deepEqual(stripSpot(was, 3, 'k4', 9, false, 1), { at: 3, key: 'k4', place: 0, by: 0 });
});
