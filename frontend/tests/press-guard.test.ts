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
