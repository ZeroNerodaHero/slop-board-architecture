import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLEAR_MS, KEY_LOST_MS, type PressBy, PressGuard, type PressMeans } from '../src/infra/press-guard.ts';

const SAVE_MS = 300;
const WAYS: PressBy[] = ['mouse', 'touch', 'keys'];

function press(guard: PressGuard, by: PressBy, now: number): PressMeans {
  guard.start(by, now);
  if (by === 'keys') {
    const means = guard.take(by, now);
    guard.end(by, now + 40);
    return means;
  }
  guard.end(by, now + 40);
  return guard.take(by, now + 40);
}

function failed(): PressGuard {
  const guard = new PressGuard();
  guard.setFailed(true, 0);
  return guard;
}

for (const by of WAYS) {
  for (const gap of [300, 800, 1500]) {
    test(`a second press ${gap} ms after retry by ${by} ${gap < SAVE_MS + CLEAR_MS ? 'does nothing' : 'is a new press'}`, () => {
      const guard = failed();
      assert.equal(press(guard, by, 5000), 'retry');
      guard.setFailed(false, 5000 + SAVE_MS - 1);
      assert.equal(press(guard, by, 5000 + gap), gap < SAVE_MS + CLEAR_MS ? null : 'go');
    });
  }

  test(`presses every 800 ms by ${by} never publish`, () => {
    const guard = failed();
    press(guard, by, 5000);
    guard.setFailed(false, 5300);
    for (let i = 1; i < 10; i += 1) assert.equal(press(guard, by, 5000 + i * 800), null);
  });

  test(`a press that began as retry by ${by} ends as nothing once the save worked`, () => {
    const guard = failed();
    guard.start(by, 5000);
    guard.setFailed(false, 5300);
    guard.end(by, 7000);
    assert.equal(guard.take(by, 7000), null);
    assert.equal(guard.waitMs(7000), CLEAR_MS);
  });
}

test('while a press is held the clear moment does not start', () => {
  const guard = failed();
  guard.start('keys', 5000);
  assert.equal(guard.take('keys', 5000), 'retry');
  guard.setFailed(false, 5300);
  for (let now = 5400; now < 20000; now += 400) guard.repeat(now);
  assert.ok((guard.waitMs(20000) ?? 0) > 0);
  assert.equal(guard.take('keys', 20000), null);
});

test('moving away and back after the save lets the same hand publish, not the other', () => {
  const guard = failed();
  press(guard, 'mouse', 5000);
  guard.leave('mouse');
  guard.setFailed(false, 5300);
  assert.equal(press(guard, 'mouse', 5350), null);
  guard.leave('mouse');
  assert.equal(press(guard, 'keys', 5450), null);
  guard.leave('mouse');
  assert.equal(press(guard, 'mouse', 5550), 'go');
});

test('with no failed save every press and every click goes through', () => {
  const guard = new PressGuard();
  for (const by of WAYS) {
    assert.equal(press(guard, by, 100), 'go');
    assert.equal(guard.take(by, 200), 'go');
    guard.setFailed(false, 250);
    assert.equal(guard.waitMs(250), 0);
  }
  assert.equal(guard.wary, false);
});

test('a press held while a save fails does not retry or publish', () => {
  const guard = new PressGuard();
  guard.start('mouse', 100);
  guard.setFailed(true, 200);
  guard.end('mouse', 300);
  assert.equal(guard.take('mouse', 300), null);
  assert.equal(guard.wary, true);
});

test('a mouse held on retry while enter sends it never publishes', () => {
  const guard = failed();
  guard.start('mouse', 5000);
  assert.equal(press(guard, 'keys', 5010), 'retry');
  guard.setFailed(false, 5300);
  assert.equal(guard.waitMs(9000), null);
  guard.end('mouse', 9000);
  assert.equal(guard.take('mouse', 9000), null);
  assert.equal(press(guard, 'mouse', 9500), null);
  assert.equal(press(guard, 'mouse', 10700), 'go');
});

test('clicks with no press before them restart the clear moment', () => {
  const guard = failed();
  assert.equal(guard.take('keys', 5000), 'retry');
  guard.setFailed(false, 5300);
  for (const now of [5900, 6500, 7100]) assert.equal(guard.take('keys', now), null);
  assert.equal(guard.take('keys', 8200), 'go');
});

test('leaving the window lets go of everything', () => {
  const guard = failed();
  press(guard, 'mouse', 5000);
  guard.setFailed(false, 5300);
  guard.start('keys', 5400);
  guard.endAll(6000);
  assert.equal(guard.waitMs(6000), CLEAR_MS);
});

test('a key whose release never arrives does not keep publish off for good', () => {
  const guard = failed();
  guard.start('keys', 5000);
  assert.equal(guard.take('keys', 5000), 'retry');
  guard.setFailed(false, 5300);
  assert.equal(press(guard, 'mouse', 6900), null);
  assert.equal(guard.waitMs(5000 + KEY_LOST_MS), CLEAR_MS);
  assert.equal(press(guard, 'mouse', 5000 + KEY_LOST_MS + CLEAR_MS), 'go');
});

for (const says of ['mouse', 'touch'] as const) {
  const tap = (guard: PressGuard, now: number): PressMeans => {
    guard.start('touch', now);
    guard.end('touch', now + 40);
    return guard.take(says, now + 41);
  };

  test(`a tap whose click says ${says} retries, waits out the clear moment, then publishes`, () => {
    const guard = failed();
    assert.equal(tap(guard, 5000), 'retry');
    guard.setFailed(false, 5300);
    assert.equal(tap(guard, 5800), null);
    assert.equal(tap(guard, 6500), null);
    assert.equal(guard.waitMs(7600), 0);
    assert.equal(tap(guard, 7600), 'go');
    assert.equal(tap(guard, 9000), 'go');
  });

  test(`a tap that began as retry and whose click says ${says} never publishes`, () => {
    const guard = failed();
    guard.start('touch', 5000);
    guard.setFailed(false, 5300);
    guard.end('touch', 9000);
    assert.equal(guard.take(says, 9000), null);
    assert.equal(tap(guard, 9500), null);
    assert.equal(tap(guard, 10600), 'go');
  });

  test(`a tap whose click says ${says} while the mouse is held on retry never publishes`, () => {
    const guard = failed();
    guard.start('mouse', 5000);
    assert.equal(tap(guard, 5100), 'retry');
    guard.setFailed(false, 5400);
    assert.equal(tap(guard, 7000), null);
    guard.end('mouse', 9000);
    assert.equal(guard.take('mouse', 9000), null);
  });

  test(`a click with no press before it that says ${says} publishes once the clear moment has passed`, () => {
    const guard = failed();
    assert.equal(guard.take(says, 5000), 'retry');
    guard.setFailed(false, 5300);
    assert.equal(guard.take(says, 5900), null);
    assert.equal(guard.take(says, 6800), null);
    assert.equal(guard.take(says, 7800), 'go');
    assert.equal(guard.take(says, 7900), 'go');
  });
}

for (const by of ['mouse', 'touch'] as const) {
  test(`a press by ${by} on retry held while the window is left never publishes`, () => {
    const guard = failed();
    guard.start(by, 5000);
    guard.endAll(5100);
    guard.setFailed(false, 5300);
    assert.equal(guard.waitMs(9000), 0);
    guard.end(by, 9000);
    assert.equal(guard.take('mouse', 9000), null);
    assert.equal(press(guard, by, 9500), 'go');
  });
}

test('a click with no press before it does nothing while a press is held', () => {
  const guard = failed();
  guard.start('keys', 5000);
  assert.equal(guard.take('keys', 5000), 'retry');
  guard.setFailed(false, 5300);
  guard.repeat(7000);
  assert.equal(guard.take('mouse', 7000), null);
});

for (const by of WAYS) {
  test(`a failed save that a later save made good lets a press by ${by} publish after the clear moment`, () => {
    const guard = failed();
    guard.setFailed(false, 5000);
    assert.equal(press(guard, by, 5500), null);
    assert.equal(guard.waitMs(6600), 0);
    assert.equal(press(guard, by, 6600), 'go');
  });
}

function doubled(guard: PressGuard, now: number): PressMeans {
  for (const at of [now, now + 80]) {
    guard.start('touch', at);
    guard.end('touch', at + 40);
  }
  return guard.take('mouse', now + 121, 2);
}

test('a double tap that arrives as one click with a count of 2 retries and never publishes', () => {
  const guard = failed();
  assert.equal(doubled(guard, 5000), 'retry');
  guard.setFailed(false, 5300);
  assert.equal(doubled(guard, 5700), null);
  assert.equal(guard.waitMs(7000), 0);
  assert.equal(press(guard, 'touch', 7000), 'go');
});

test('a double tap that arrives as one click retries again when the save failed again', () => {
  const guard = failed();
  assert.equal(doubled(guard, 5000), 'retry');
  guard.setFailed(true, 5300);
  assert.equal(doubled(guard, 7000), 'retry');
  assert.equal(press(guard, 'touch', 9000), 'retry');
});

test('a double tap that arrives as one click with a count of 2 publishes when no save failed', () => {
  const guard = new PressGuard();
  assert.equal(doubled(guard, 5000), 'go');
  assert.equal(doubled(guard, 9000), 'go');
});

test('a double tap that arrives as one click publishes once the clear second after a retry has passed', () => {
  const guard = failed();
  assert.equal(doubled(guard, 5000), 'retry');
  guard.setFailed(false, 5300);
  assert.equal(doubled(guard, 7000), 'go');
});

test('the second click of a double click that began on another button never publishes', () => {
  const guard = new PressGuard();
  guard.start('mouse', 5000);
  guard.end('mouse', 5040);
  assert.equal(guard.take('mouse', 5041, 2), null);
  assert.equal(press(guard, 'mouse', 6000), 'go');
});

test('a press that was dragged off long before does not make that second click whole', () => {
  const guard = new PressGuard();
  guard.start('touch', 1000);
  guard.end('touch', 1200);
  guard.start('touch', 5000);
  guard.end('touch', 5040);
  assert.equal(guard.take('mouse', 5041, 2), null);
});

for (const by of ['mouse', 'touch'] as const) {
  test(`a double press by ${by} that arrives as two clicks publishes once`, () => {
    const guard = new PressGuard();
    assert.equal(press(guard, by, 5000), 'go');
    guard.start(by, 5080);
    guard.end(by, 5120);
    assert.equal(guard.take(by, 5120, 2), null);
  });

  test(`a double press by ${by} that arrives as two clicks retries once`, () => {
    const guard = failed();
    assert.equal(press(guard, by, 5000), 'retry');
    guard.start(by, 5080);
    guard.end(by, 5120);
    assert.equal(guard.take(by, 5120, 2), null);
    assert.equal(press(guard, by, 6000), 'retry');
  });

  test(`a double press by ${by} that began on retry and ends after the save never publishes`, () => {
    const guard = failed();
    guard.start(by, 5000);
    guard.end(by, 5040);
    guard.setFailed(false, 5060);
    guard.start(by, 5080);
    guard.end(by, 5120);
    assert.equal(guard.take(by, 5121, 2), null);
  });
}

for (const by of WAYS)
  test(`once a failed press on publish is freed, a press by ${by} publishes at once, and one that began on retry too`, () => {
    for (const order of ['freed first', 'saved first']) {
      const guard = failed();
      assert.equal(guard.take(by, 50), 'retry');
      guard.start(by, 100);
      if (order === 'freed first') guard.free();
      assert.ok(order === 'saved first' || guard.waitMs(150) === 0);
      guard.setFailed(false, 200);
      if (order === 'saved first') guard.free();
      guard.end(by, 210);
      assert.deepEqual([guard.take(by, 210), guard.waitMs(210)], ['go', 0], order);
      assert.equal(press(guard, by, 900), 'go', order);
    }
  });

test('a freed press holds for one failed save only', () => {
  const guard = failed();
  guard.free();
  assert.equal(press(guard, 'touch', 50), 'retry', 'while the save is failed it stays retry');
  guard.setFailed(false, 200);
  guard.setFailed(true, 5000);
  guard.setFailed(false, 5300);
  assert.equal(press(guard, 'touch', 5400), null);
  const again = failed();
  again.free();
  again.setFailed(true, 100);
  again.setFailed(false, 300);
  assert.equal(press(again, 'touch', 400), null);
});

test('a double tap on a freed publish publishes once, as one click or as two', () => {
  const one = failed();
  one.free();
  one.setFailed(false, 200);
  assert.equal(doubled(one, 300), 'go');
  const two = failed();
  two.free();
  two.setFailed(false, 200);
  assert.equal(press(two, 'touch', 300), 'go');
  two.start('touch', 380);
  two.end('touch', 420);
  assert.equal(two.take('touch', 420, 2), null);
});

test('a tap within half a second of the failed press counts for itself once the press is freed', () => {
  for (const began of ['after', 'before']) {
    const guard = new PressGuard();
    assert.equal(press(guard, 'touch', 0), 'go');
    guard.setFailed(true, 40);
    guard.free();
    if (began === 'before') guard.start('touch', 340);
    guard.setFailed(false, 355);
    if (began === 'after') guard.start('touch', 388);
    guard.end('touch', 390);
    assert.equal(guard.take('touch', 390, 2), 'go', began);
    guard.start('touch', 470);
    guard.end('touch', 480);
    assert.equal(guard.take('touch', 480, 3), null, began);
  }
});

test('a tap on retry within half a second of the failed press on publish retries, and a double one once', () => {
  const guard = new PressGuard();
  assert.equal(press(guard, 'touch', 0), 'go');
  guard.setFailed(true, 40);
  guard.countNext();
  guard.start('touch', 340);
  guard.end('touch', 345);
  assert.equal(guard.take('touch', 345, 2), 'retry');
  guard.start('touch', 430);
  guard.end('touch', 435);
  assert.equal(guard.take('touch', 435, 3), null);
  guard.setFailed(false, 500);
  assert.equal(press(guard, 'touch', 900), null, 'the lock stays');
});

const lifted = (by: PressBy): PressGuard => {
  const guard = failed();
  guard.start(by, 5000);
  if (by === 'keys') guard.take(by, 5000);
  guard.setFailed(false, 5300);
  guard.end(by, 6000);
  if (by !== 'keys') guard.take(by, 6000);
  return guard;
};

for (const by of WAYS) {
  test(`a press by ${by} made inside the clear second does nothing, also when a later timer ran first`, () => {
    const guard = lifted(by);
    assert.equal(guard.waitMs(7500), 0);
    assert.equal(press(guard, by, 6200), null);
  });

  test(`a press by ${by} made past the clear second publishes, whether a later timer ran first or not`, () => {
    for (const timer of [true, false]) {
      const guard = lifted(by);
      if (timer) assert.equal(guard.waitMs(9000), 0);
      assert.equal(press(guard, by, 6000 + CLEAR_MS), 'go');
    }
  });
}

test('a lift the page hears after the save was good does not shorten the clear second', () => {
  const guard = failed();
  guard.start('touch', 5000);
  guard.setFailed(false, 5300);
  guard.end('touch', 5040);
  assert.equal(guard.take('touch', 5040), null);
  assert.equal(guard.waitMs(5300), CLEAR_MS);
  assert.equal(press(guard, 'touch', 6200), null);
});

test('a key heard again after a later timer gave it up is still held', () => {
  const guard = failed();
  guard.start('keys', 5000);
  assert.equal(guard.take('keys', 5000), 'retry');
  guard.setFailed(false, 5300);
  assert.equal(guard.waitMs(9500), 0);
  guard.repeat(7900);
  assert.equal(guard.waitMs(8000), KEY_LOST_MS - 100);
  assert.equal(press(guard, 'mouse', 9200), null);
});

function doubledWithTimer(guard: PressGuard, now: number): PressMeans {
  guard.start('touch', now);
  guard.end('touch', now + 40);
  guard.waitMs(now + 5000);
  guard.start('touch', now + 80);
  guard.end('touch', now + 120);
  return guard.take('mouse', now + 121, 2);
}

test('a double tap stays one double when a much later timer runs between its taps', () => {
  assert.equal(doubledWithTimer(new PressGuard(), 5000), 'go');
  const guard = failed();
  assert.equal(doubledWithTimer(guard, 5000), 'retry');
  guard.setFailed(false, 5300);
  assert.equal(doubledWithTimer(guard, 5700), null, 'inside the clear second');
  assert.equal(doubledWithTimer(guard, 7000), 'go');
});
