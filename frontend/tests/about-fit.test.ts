import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type AboutBlock, fits } from '../src/infra/about-blocks.ts';
import { asSaved, drawnOf, NONE_TALLER, onlyMoves, sameTaller, split } from '../src/infra/about-fit.ts';

const block = (id: string, col: number, row: number, w: number, h: number) => ({ id, kind: 'text', col, row, w, h }) as unknown as AboutBlock;
const heights = (list: AboutBlock[]) => list.map((b) => b.h).join();

test('a box is drawn taller and the saved list stays as it was', () => {
  const saved = [block('a', 1, 1, 8, 4), block('b', 9, 1, 8, 4)];
  const drawn = drawnOf(saved, 16, new Map([['a', 6]]));
  assert.equal(heights(drawn), '6,4');
  assert.equal(heights(saved), '4,4');
  assert.equal(drawn[1], saved[1]);
});

test('with nothing taller the saved list itself is drawn', () => {
  const saved = [block('a', 1, 1, 8, 4)];
  for (const taller of [NONE_TALLER, new Map([['a', 4]]), new Map([['a', 2]]), new Map([['gone', 9]])]) assert.equal(drawnOf(saved, 16, taller), saved);
});

test('a taller box never covers the one below, also when that one moved up since', () => {
  const taller = new Map([
    ['a', 9],
    ['b', 9]
  ]);
  for (const row of [5, 6, 8]) {
    const drawn = drawnOf([block('a', 1, 1, 8, 4), block('b', 4, row, 8, 4)], 16, taller);
    assert.equal(drawn[0]!.h, row - 1);
    for (const b of drawn) assert.ok(fits(drawn, b, 16, b.id));
  }
});

test('only the block the person changed is saved taller', () => {
  const need = new Map([
    ['a', 6],
    ['b', 7]
  ]);
  const { saved, drawn } = split(need, new Set(['b', 'c']));
  assert.deepEqual([...saved], [['b', 7]]);
  assert.deepEqual([...drawn], [['a', 6]]);
});

test('a move alone does not count as changing the block', () => {
  assert.ok(onlyMoves({ col: 2, row: 3 }));
  for (const part of [{ h: 3 }, { w: 3, col: 1 }, { md: 'x' }, { align: 'center' as const }]) assert.ok(!onlyMoves(part));
});

test('the same heights are the same', () => {
  assert.ok(sameTaller(new Map([['a', 1]]), new Map([['a', 1]])));
  assert.ok(!sameTaller(new Map([['a', 1]]), new Map([['b', 1]])));
  assert.ok(!sameTaller(new Map([['a', 1]]), NONE_TALLER));
});

test('a box the person sizes is no longer drawn taller, the others are', () => {
  const taller = new Map([
    ['a', 6],
    ['b', 5]
  ]);
  assert.deepEqual([...asSaved(taller, 'a')], [['b', 5]]);
  assert.equal(asSaved(taller, 'c'), taller);
});
