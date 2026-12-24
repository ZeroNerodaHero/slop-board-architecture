import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type AboutBlock, biggest, fits } from '../src/infra/about-blocks.ts';
import { asSaved, drawnOf, NONE_TALLER, onlyMoves, regridded, sameTaller, split } from '../src/infra/about-fit.ts';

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

test('a grid size change brings the saved sizes to the new grid, and shortens every block when they no longer fit', () => {
  const page = (n: number, h: number) => Array.from({ length: n * 2 }, (_, i) => block(`b${i}`, 1 + (i % 2) * 8, 1 + Math.floor(i / 2) * 7, 8, h));
  assert.deepEqual(new Set(regridded(page(4, 5), 16, 32).map((b) => b.h)), new Set([10]));
  const tall = regridded(page(22, 7), 16, 8);
  assert.equal(tall.length, 44);
  assert.ok(tall.every((b) => b.w === 4 && b.h === 3));
});

test('on a page with room a box keeps its free rows through the small grid and back', () => {
  const page = [block('left', 1, 1, 5, 3), block('mid', 6, 1, 4, 5), block('right', 10, 1, 7, 3), block('foot', 1, 20, 8, 2)];
  const small = regridded(page, 16, 8);
  const normal = regridded(small, 8, 16);
  for (const [name, blocks, cols] of [
    ['small', small, 8],
    ['normal', normal, 16]
  ] as const) {
    const mid = blocks.find((b) => b.id === 'mid')!;
    assert.ok(biggest(blocks, mid, cols).h >= mid.h * 3, `on the ${name} grid the box has no free row below, so its words are cut in the editor`);
    assert.deepEqual(new Set(blocks.slice(0, 3).map((b) => b.row)), new Set([1]));
  }
});

test('a box made narrower on the small grid keeps the free row it had below', () => {
  const page = [0, 1, 2].flatMap((r) => [block(`a${r}`, 1, 1 + r * 4, 5, 3), block(`b${r}`, 6, 1 + r * 4, 5, 3), block(`c${r}`, 11, 1 + r * 4, 6, 3)]);
  const small = regridded(page, 16, 8);
  assert.deepEqual(
    small.map((b) => [b.col, b.row, b.w, b.h]),
    [0, 1, 2].flatMap((r) => [
      [1, 1 + r * 3, 3, 2],
      [4, 1 + r * 3, 2, 2],
      [6, 1 + r * 3, 3, 2]
    ]),
    'the middle boxes have no row for the words that no longer fit beside, so they are cut in the editor'
  );
});

test('from an even page the large and the small grid lead back to the page it was', () => {
  const page = Array.from({ length: 8 }, (_, i) => block(`b${i}`, 1 + (i % 2) * 8, 1 + Math.floor(i / 2) * 6, 8, 4));
  let now = page;
  let cols = 16;
  for (const to of [8, 32, 16, 32, 8, 16]) {
    now = regridded(now, cols, to);
    cols = to;
  }
  assert.deepEqual(now, page);
});

test('no block is lost or crushed when a tall page goes to the large grid and then to the small one', () => {
  for (const [n, h, apart, w] of [
    [22, 7, 7, 8],
    [30, 5, 5, 8],
    [22, 7, 7, 7]
  ] as const) {
    const page = Array.from({ length: n * 2 }, (_, i) => block(`b${i}`, 1 + (i % 2) * w, 1 + Math.floor(i / 2) * apart, w, h));
    const large = regridded(page, 16, 32);
    const small = regridded(large, 32, 8);
    assert.equal(small.length, n * 2);
    assert.ok(small.every((b) => b.w >= 3 && b.h >= Math.floor(h / 2)));
  }
});

test('a picture beside two texts keeps its shape when the row has to narrow', () => {
  const saved = [block('a', 1, 1, 5, 5), { ...block('pic', 6, 1, 5, 5), kind: 'image' as const }, block('c', 11, 1, 6, 5), block('d', 1, 8, 5, 5), block('e', 6, 8, 5, 5), block('f', 11, 8, 6, 5)];
  const small = regridded(saved, 16, 8);
  assert.deepEqual(small.map((b) => [b.id, b.col, b.w, b.h]), [['a', 1, 2, 3], ['pic', 3, 3, 3], ['c', 6, 3, 3], ['d', 1, 2, 3], ['e', 3, 3, 3], ['f', 6, 3, 3]]);
});

test('the last row of a page filled to its end stays the last row', () => {
  const saved = [block('a', 1, 68, 3, 23), block('b', 4, 68, 13, 21), block('c', 1, 91, 16, 32), block('d', 5, 159, 12, 2)];
  const small = regridded(saved, 16, 8);
  assert.deepEqual(small.map((b) => [b.id, b.col, b.row, b.w, b.h]), [['a', 1, 35, 2, 11], ['b', 3, 35, 6, 10], ['c', 1, 46, 8, 16], ['d', 3, 80, 6, 1]]);
});

test('of boxes that lose the same a picture is narrowed last', () => {
  const saved = [block('a', 1, 1, 4, 4), { ...block('p', 5, 1, 4, 4), kind: 'image' as const }, { ...block('q', 9, 1, 3, 4), kind: 'image' as const }, { ...block('r', 12, 1, 3, 4), kind: 'image' as const }, block('e', 15, 1, 2, 4)];
  assert.deepEqual(regridded(saved, 16, 8).map((b) => [b.id, b.col, b.w]), [['a', 1, 2], ['p', 3, 2], ['q', 5, 2], ['r', 7, 1], ['e', 8, 1]]);
});

test('a page whose rows fit as they are gets no row added', () => {
  const saved = [block('a', 1, 1, 8, 3), block('b', 9, 1, 8, 3), block('c', 1, 5, 3, 4), block('d', 4, 5, 5, 4), block('e', 9, 5, 8, 4), block('f', 1, 11, 8, 3)];
  assert.deepEqual(regridded(saved, 16, 8).map((b) => [b.id, b.row, b.h]), [['a', 1, 2], ['b', 1, 2], ['c', 3, 2], ['d', 3, 2], ['e', 3, 2], ['f', 6, 2]]);
});

test('rows with the same columns narrow the same ones, also when only one of them holds a picture', () => {
  const at = [1, 4, 7, 10, 13];
  const saved = [1, 5].flatMap((row) => at.map((col, i) => ({ ...block(`${row}${i}`, col, row, i === 4 ? 4 : 3, 4), ...(row === 1 && i === 1 ? { kind: 'image' as const } : {}) })));
  const columns = regridded(saved, 16, 8).map((b) => [b.col, b.w].join());
  assert.deepEqual(columns.slice(0, 5), ['1,1', '2,2', '4,1', '5,2', '7,2']);
  assert.deepEqual(columns.slice(5), columns.slice(0, 5));
});
