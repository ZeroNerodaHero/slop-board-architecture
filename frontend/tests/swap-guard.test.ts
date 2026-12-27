import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DOUBLE_MS } from '../src/infra/press-guard.ts';
import { FRAME_MS, type Spot, SWAP_MS, SwapGuard } from '../src/infra/swap-guard.ts';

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

for (const by of WAYS) {
  test(`a frame drawn long after the quiet time does not block a press by ${by}`, () => {
    const guard = new SwapGuard();
    assert.equal(press(guard, by, PENCIL, 1000), true);
    guard.swap(1035);
    guard.drawn(5000);
    assert.equal(press(guard, by, PUBLISH, 5100), true);
  });

  test(`a late frame leaves the quiet time for a press by ${by} where it was`, () => {
    const early = new SwapGuard();
    const after = new SwapGuard();
    for (const guard of [early, after]) {
      press(guard, by, PENCIL, 1000);
      guard.swap(1035);
      guard.drawn(1035 + FRAME_MS + 1);
    }
    assert.equal(press(early, by, PUBLISH, 1034 + SWAP_MS, 0), false);
    assert.equal(press(after, by, PUBLISH, 1035 + SWAP_MS), true);
  });

  test(`leaving the profile ends the quiet time for a press by ${by}`, () => {
    const guard = swapped(by);
    guard.end(1200);
    guard.drawn(1210);
    assert.equal(press(guard, by, PUBLISH, 1250), true);
  });

  test(`a press by ${by} before the profile was left still counts for the next swap`, () => {
    const guard = swapped(by);
    guard.end(1200);
    guard.swap(1200);
    assert.equal(press(guard, by, PUBLISH, 1300), false);
  });
}

test('a frame from an older swap does not extend a quiet time that has ended', () => {
  const guard = new SwapGuard();
  assert.equal(press(guard, 'finger', PENCIL, 1000), true);
  guard.swap(1035);
  assert.equal(press(guard, 'finger', PENCIL, 2000), true);
  guard.swap(2035);
  guard.drawn(2035 + SWAP_MS + 10);
  assert.equal(press(guard, 'finger', PUBLISH, 2035 + SWAP_MS + 50), true);
});

test('a key held while the profile is left stays held until it is pressed again', () => {
  const guard = swapped('keyboard');
  guard.end(1500);
  for (let at = 1510; at < 4000; at += 33) assert.equal(guard.key(true, at), true, `at ${at}`);
  assert.equal(press(guard, 'keyboard', null, 4100), true);
});

test('a press under way while the profile is left does nothing and blocks nothing after it', () => {
  const guard = swapped('finger');
  guard.point(PUBLISH, 1190);
  guard.end(1200);
  assert.equal(guard.click(PUBLISH, 1230), true);
  assert.equal(press(guard, 'finger', PUBLISH, 1300), true);
});

function typedElsewhere(): SwapGuard {
  const guard = new SwapGuard();
  assert.equal(press(guard, 'mouse', PUBLISH, 1000), true);
  assert.equal(press(guard, 'keyboard', null, 2000), true);
  guard.swap(2030, true);
  guard.drawn(2030 + DRAWN_MS);
  return guard;
}

test('keys pressed in a field that stayed through the swap all work', () => {
  const guard = typedElsewhere();
  for (let at = 2100; at < 4000; at += 150) assert.equal(press(guard, 'keyboard', null, at), true, `at ${at}`);
});

test('a key held in a field over the swap goes on', () => {
  assert.equal(typedElsewhere().key(true, 2100), false);
});

test('a second press by finger or mouse does nothing also when the focus stayed elsewhere', () => {
  for (const by of ['finger', 'mouse'] as const) {
    const guard = new SwapGuard();
    assert.equal(press(guard, by, PUBLISH, 1000), true);
    guard.swap(1035, true);
    assert.equal(press(guard, by, PENCIL, 1200), false);
  }
});

const BLOCK = { x: 195, y: 330 };
for (const by of WAYS.filter((way) => way !== 'keyboard')) {
  test(`a press by ${by} elsewhere ends the quiet time where the bar was swapped`, () => {
    const guard = swapped(by);
    assert.equal(press(guard, by, BLOCK, 1150), true);
    assert.equal(press(guard, by, PUBLISH, 1300), true);
  });

  test(`the first of two presses by ${by} elsewhere and back ends it also when the frame came late`, () => {
    const guard = new SwapGuard();
    press(guard, by, PENCIL, 1000);
    guard.swap(1035);
    assert.equal(press(guard, by, BLOCK, 1080, 5), true);
    guard.drawn(1035 + FRAME_MS);
    assert.equal(press(guard, by, PUBLISH, 1300), true);
  });
}

test('a press elsewhere that only began, or began before the one that swapped, ends nothing', () => {
  const open = swapped('finger');
  open.point(BLOCK, 1100);
  assert.equal(press(open, 'finger', PUBLISH, 1200), false);
  const early = new SwapGuard();
  early.point(BLOCK, 900);
  early.swap(1035);
  assert.equal(press(early, 'finger', BLOCK, 1200), false);
});

test('after a press elsewhere the next swap has a quiet time of its own', () => {
  const guard = swapped('finger');
  press(guard, 'finger', BLOCK, 1150);
  assert.equal(press(guard, 'finger', PUBLISH, 1300), true);
  guard.swap(1335);
  assert.equal(press(guard, 'finger', PENCIL, 1500), false);
});

test('a key held over the swap stays held after a press elsewhere', () => {
  const guard = swapped('keyboard');
  assert.equal(press(guard, 'mouse', BLOCK, 1200), true);
  assert.equal(guard.key(true, 1300), true);
});

test('keys in another field work after a publish by mouse landed, and after a press elsewhere', () => {
  for (const between of [false, true]) {
    const guard = new SwapGuard();
    assert.equal(press(guard, 'mouse', PUBLISH, 1000), true);
    guard.swap(1035, true);
    if (between) assert.equal(press(guard, 'mouse', BLOCK, 1100), true);
    for (let at = 1150; at < 2000; at += 120) assert.equal(press(guard, 'keyboard', null, at), true, `at ${at}`);
  }
});
