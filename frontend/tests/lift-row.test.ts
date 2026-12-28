import assert from 'node:assert/strict';
import { test } from 'node:test';

import { gapOf, placeOf, scrollStep, shiftOf } from '../src/infra/lift-row.ts';

const stackOf = (heights: number[], gap = 4) => {
  let y = 0;
  const tops = heights.map((height) => {
    const top = y;
    y += height + gap;
    return top;
  });
  return { tops, heights };
};
const endOf = ({ tops, heights }: { tops: number[]; heights: number[] }, from: number) => tops.at(-1)! + heights.at(-1)! - heights[from]!;

const even = stackOf([40, 40, 40, 40]);
const uneven = stackOf([40, 260, 40, 64, 40]);

test('a held row that did not move keeps its place', () => {
  for (const stack of [even, uneven]) stack.tops.forEach((top, i) => assert.equal(placeOf(stack, i, top), i));
});

test('a held row takes the place of a neighbour once it covers its middle', () => {
  assert.equal(placeOf(even, 1, 44 + 23), 1);
  assert.equal(placeOf(even, 1, 44 + 25), 2);
  assert.equal(placeOf(even, 1, 44 - 23), 1);
  assert.equal(placeOf(even, 1, 44 - 25), 0);
});

test('every row reaches both ends of its list, whatever the heights are', () => {
  for (const stack of [even, uneven, stackOf([260, 20]), stackOf([20, 260]), stackOf([20, 260, 20])])
    stack.tops.forEach((_, i) => {
      assert.equal(placeOf(stack, i, 0), 0);
      assert.equal(placeOf(stack, i, endOf(stack, i)), stack.tops.length - 1);
    });
});

test('a row going down never goes back a place on the way', () => {
  for (const stack of [even, uneven])
    stack.tops.forEach((_, i) => {
      let last = 0;
      for (let top = 0; top <= endOf(stack, i); top += 1) {
        const to = placeOf(stack, i, top);
        assert.ok(to >= last);
        last = to;
      }
    });
});

test('the rows step aside by the room of the held row, and end where the new order puts them', () => {
  const { tops, heights } = uneven;
  const gap = gapOf(uneven);
  assert.equal(gap, 4);
  for (let from = 0; from < tops.length; from += 1)
    for (let to = 0; to < tops.length; to += 1) {
      const order = tops.map((_, i) => i).filter((i) => i !== from);
      order.splice(to, 0, from);
      const after = stackOf(order.map((i) => heights[i]!));
      order.forEach((i, at) => {
        if (i !== from) assert.equal(tops[i]! + shiftOf(i, from, to, heights[from]! + gap), after.tops[at]);
      });
    }
});

test('a list of one row has no gap and one place', () => {
  const one = stackOf([40]);
  assert.equal(gapOf(one), 0);
  assert.equal(placeOf(one, 0, 0), 0);
});

test('the pane scrolls faster nearer its edge, and not in the middle', () => {
  const step = (now: number, start = 300, ms = 16) => scrollStep({ low: 100, high: 700, start, now, ms });
  assert.equal(step(300), 0);
  assert.equal(step(652), 0);
  assert.ok(step(660) > 0 && step(660) < step(695));
  assert.ok(step(140) < 0 && step(140) > step(105));
  assert.equal(step(700), step(900));
  assert.equal(step(695, 300, 4000), step(695, 300, 50));
});

test('a row picked up at the edge does not scroll the pane until it goes further out', () => {
  const step = (now: number) => scrollStep({ low: 100, high: 700, start: 690, now, ms: 16 });
  assert.equal(step(690), 0);
  assert.equal(step(670), 0);
  assert.ok(step(698) > 0);
});
