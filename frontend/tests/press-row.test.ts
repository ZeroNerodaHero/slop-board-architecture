import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PressRow, SAME_PRESS_MS } from '../src/infra/press-row.ts';

const X = [354, 330] as const;
const OK = [362, 817] as const;

function shownBy(press: (row: PressRow) => unknown): PressRow {
  const row = new PressRow();
  assert.equal(press(row), false);
  row.show(1030);
  return row;
}
const byTap = () => shownBy((row) => row.tap(1000, ...X, false));
const byKey = (key: string) => shownBy((row) => row.key(1000, key, false));

for (const gap of [60, 150, 300, 450]) {
  test(`a second tap ${gap} ms later in the same place belongs to the first`, () => {
    assert.equal(byTap().tap(1000 + gap, X[0] + 12, X[1] - 9, true), true);
    assert.equal(byTap().tap(1000 + gap, ...X, false), true);
  });
  test(`the same key ${gap} ms later belongs to the first press`, () => assert.equal(byKey('Escape').key(1000 + gap, 'Escape', false), true));
}

test('a tap somewhere else on the sheet counts at once', () => assert.equal(byTap().tap(1060, ...OK, false), false));

test('another key counts at once', () => assert.equal(byKey('Escape').key(1060, 'Enter', false), false));

test('a press that began before the sheet stood does not count, wherever it is', () => {
  assert.equal(byTap().tap(1029, ...OK, false), true);
  assert.equal(byKey('Escape').key(1029, 'Enter', false), true);
});

test('a row of taps belongs to its first until half a second goes by without one', () => {
  const row = byTap();
  for (const at of [1300, 1600, 1900, 2200]) assert.equal(row.tap(at, ...X, true), true);
  assert.equal(row.tap(2200 + SAME_PRESS_MS, ...X, true), false);
});

test('a held key never counts, a press of it after that does', () => {
  const row = byKey('Enter');
  for (let at = 1500; at < 3000; at += 40) assert.equal(row.key(at, 'Enter', true), true);
  assert.equal(row.key(3600, 'Enter', false), false);
});

test('the dark area counts half a second after the sheet came, wherever the tap before was', () => {
  const row = new PressRow();
  row.show(1000);
  assert.equal(row.tap(1200, 100, 90, true), true);
  assert.equal(row.tap(1650, 300, 90, true), false);
});

test('a second press on the sheet itself is a press of its own', () => {
  const row = byTap();
  assert.equal(row.tap(1700, 200, 700, false), false);
  assert.equal(row.tap(1900, 200, 700, false), false);
});

test('nothing is held back while no sheet is up', () => {
  const row = byTap();
  row.hide();
  assert.equal(row.tap(1100, ...X, true), false);
  assert.equal(row.key(1150, 'Enter', true), false);
});

test('a row made with the sheet knows the press that brought it', () => {
  const after = (gap: number, x: number, y: number) => {
    const row = new PressRow({ at: 1000, before: true, x: OK[0], y: OK[1] });
    row.show(1100);
    return row.tap(1000 + gap, x, y, false);
  };
  assert.equal(after(250, ...OK), true);
  assert.equal(after(250, ...X), false);
  assert.equal(after(SAME_PRESS_MS, ...OK), false);
});
