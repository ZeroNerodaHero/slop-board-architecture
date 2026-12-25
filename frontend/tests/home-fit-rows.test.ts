import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fitRows, rowHeight } from '../src/app/home/fit-rows.ts';

test('a small card is lower and still easy to press', () => {
  assert.equal(rowHeight(false), 56);
  assert.ok(rowHeight(true) < rowHeight(false));
  assert.ok(rowHeight(true) >= 40);
});

test('as many groups fit as their height allows, and always one', () => {
  for (const tight of [false, true]) {
    const row = rowHeight(tight);
    assert.equal(fitRows(0, tight), 1);
    assert.equal(fitRows(row * 3 + 12, tight), 3);
    assert.equal(fitRows(row * 3 + 11, tight), 2);
  }
  assert.ok(fitRows(318, true) > fitRows(318, false));
});
