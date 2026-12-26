import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DOUBLE_MS } from '../src/infra/press-guard.ts';
import { type Spot, SWAP_MS, SwapGuard } from '../src/infra/swap-guard.ts';

const PENCIL = { x: 690, y: 40 };
const PUBLISH = { x: 670, y: 44 };
const UNDO = { x: 320, y: 40 };
const DRAWN_MS = 16;

type By = 'finger' | 'mouse' | 'keyboard' | 'click alone';
const WAYS: By[] = ['finger', 'mouse', 'keyboard', 'click alone'];

function press(guard: SwapGuard, by: By, spot: Spot, at: number, held = 30): boolean {
  if (by === 'keyboard') return !guard.key(false, at) && !guard.click(null, at);
  if (by !== 'click alone') guard.point(spot, at);
  return !guard.click(spot, at + held);
}

function swapped(by: By, wait = 5, spot = PENCIL): SwapGuard {
  const guard = new SwapGuard();
  assert.equal(press(guard, by, spot, 1000), true, 'the first press works');
  guard.swap(1030 + wait);
  guard.drawn(1030 + wait + DRAWN_MS);
  return guard;
}

for (const by of WAYS) {
  for (const gap of [100, 200, 320, 450, 500])
    test(`a second press by ${by} ${gap} ms after the one that swapped the bar does nothing`, () => {
      assert.equal(press(swapped(by), by, PUBLISH, 1000 + gap), false);
    });

  test(`a second press by ${by} on a bar that came late does nothing either`, () => {
    assert.equal(press(swapped(by, 2000), by, PUBLISH, 3100), false);
  });

  test(`a press by ${by} works again ${SWAP_MS} ms after the swap`, () => {
    const guard = swapped(by);
    assert.equal(press(guard, by, PUBLISH, 1035 + DRAWN_MS + SWAP_MS), true);
  });

  test(`a row of quick presses by ${by} does nothing until it stops`, () => {
    const guard = swapped(by);
    for (let at = 1250; at < 4000; at += 250) assert.equal(press(guard, by, PUBLISH, at), false, `at ${at}`);
    assert.equal(press(guard, by, PUBLISH, 3750 + DOUBLE_MS + 50), true);
  });

  test(`with no swap every press by ${by} works`, () => {
    const guard = new SwapGuard();
    for (let at = 1000; at < 2000; at += 100) assert.equal(press(guard, by, PUBLISH, at), true);
  });
}

test('a press elsewhere right after the swap works', () => {
  assert.equal(press(swapped('finger'), 'finger', UNDO, 1200), true);
});

test('a press that began too soon does nothing however late it ends', () => {
  assert.equal(press(swapped('finger'), 'finger', PUBLISH, 1300, 4000), false);
});

test('a press that is under way while the bar is swapped does nothing', () => {
  const guard = new SwapGuard();
  assert.equal(press(guard, 'mouse', PENCIL, 1000), true);
  guard.point(PUBLISH, 1400);
  guard.swap(1450);
  assert.equal(guard.click(PUBLISH, 1480), true);
});

test('two presses that end in two clicks after the second began publish nothing', () => {
  const guard = new SwapGuard();
  guard.point(PENCIL, 1000);
  guard.point(PENCIL, 1200);
  assert.equal(guard.click(PENCIL, 1210), false);
  guard.swap(1215);
  assert.equal(guard.click(PUBLISH, 1240), true);
});

test('a key held over the swap does nothing until it is pressed again', () => {
  const guard = swapped('keyboard');
  for (let at = 1450; at < 9000; at += 33) assert.equal(guard.key(true, at), true, `at ${at}`);
  assert.equal(press(guard, 'keyboard', null, 9100), true);
  assert.equal(guard.key(true, 9600), false);
});

test('a key works right after a mouse swapped the bar', () => {
  assert.equal(press(swapped('mouse'), 'keyboard', null, 1200), true);
});
