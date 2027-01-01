import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';

import { hearFinger } from '../src/infra/hear-finger.ts';

const NAMES = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
const countOn = (at: EventTarget) => NAMES.reduce((sum, name) => sum + getEventListeners(at, name).length, 0);

function sheet() {
  const el = new EventTarget();
  const row = new EventTarget();
  const other = new EventTarget();
  const inside = new Set([row, other]);
  const said: string[] = [];
  const hand = (what: string) => () => void said.push(what);
  const stop = hearFinger(el as HTMLElement, { begin: hand('begin'), move: hand('move'), end: hand('end'), cancel: hand('cancel') });
  const send = (name: string, on: EventTarget, fingers = 1, during?: () => void) => {
    const path = inside.has(on) ? [on, el] : [on];
    for (const at of path) {
      const event = new Event(name, { cancelable: true });
      Object.defineProperties(event, { touches: { value: Array.from({ length: fingers }) }, target: { value: on }, composedPath: { value: () => path } });
      at.dispatchEvent(event);
      during?.();
    }
  };
  return { el, row, other, said, send, stop, leaves: (at: EventTarget) => inside.delete(at) };
}

test('a finger on a row that stays is heard once', () => {
  const { row, said, send } = sheet();
  send('touchstart', row);
  send('touchmove', row);
  send('touchend', row, 0);
  assert.deepEqual(said, ['begin', 'move', 'end']);
  assert.equal(countOn(row), 0);
});

test('a finger on a row that left is heard until it is up or lost', () => {
  for (const [name, last] of [
    ['touchend', 'end'],
    ['touchcancel', 'cancel']
  ] as const) {
    const { el, row, said, send, leaves } = sheet();
    send('touchstart', row);
    send('touchmove', row);
    leaves(row);
    send('touchmove', row);
    send(name, row, 0);
    assert.deepEqual(said, ['begin', 'move', 'move', last]);
    assert.equal(countOn(row), 0);
    assert.equal(countOn(el), 4);
    send('touchmove', row);
    assert.equal(said.length, 4);
  }
});

test('a row that leaves while a move is told is not heard twice', () => {
  const { row, said, send, leaves } = sheet();
  send('touchstart', row);
  send('touchmove', row, 1, () => leaves(row));
  assert.deepEqual(said, ['begin', 'move']);
});

test('a second finger ends the watch over the first', () => {
  const { row, other, said, send, leaves } = sheet();
  send('touchstart', row);
  leaves(row);
  send('touchstart', other, 2);
  assert.deepEqual([countOn(row), countOn(other)], [0, 0]);
  send('touchmove', row, 2);
  send('touchend', row, 1);
  assert.deepEqual(said, ['begin', 'begin']);
});

test('a new touch and a sheet that closes leave nothing on the row', () => {
  const { el, row, other, said, send, stop, leaves } = sheet();
  send('touchstart', row);
  send('touchstart', other);
  assert.equal(countOn(row), 0);
  leaves(other);
  stop();
  assert.deepEqual([countOn(el), countOn(other)], [0, 0]);
  send('touchmove', other);
  send('touchend', other, 0);
  assert.deepEqual(said, ['begin', 'begin']);
});
