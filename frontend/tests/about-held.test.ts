import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { whileHeld } from '../src/shared-components/about/gesture.ts';

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const view = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844 });
class Box extends EventTarget {}
Object.assign(globalThis, { window: view, document: page, Element: Box });

const fire = (at: EventTarget, type: string, more: object = {}) => {
  const e = Object.assign(new Event(type, { cancelable: true }), more);
  at.dispatchEvent(e);
  return e;
};
let stops = 0;
const hold = () => whileHeld(7, () => void (stops += 1));

beforeEach(() => {
  stops = 0;
  page.visibilityState = 'visible';
  view.innerWidth = 390;
});

const ENDS: Record<string, () => void> = {
  Escape: () => void fire(view, 'keydown', { key: 'Escape' }),
  'a second finger': () => void fire(view, 'pointerdown', { pointerId: 8 }),
  'losing focus': () => void fire(view, 'blur'),
  'a hidden page': () => {
    page.visibilityState = 'hidden';
    fire(page, 'visibilitychange');
  },
  'a rotation': () => {
    view.innerWidth = 844;
    fire(view, 'resize');
  }
};

for (const [name, end] of Object.entries(ENDS))
  test(`${name} stops what is held, and nothing listens after it`, () => {
    const off = hold();
    end();
    assert.equal(stops, 1);
    off();
    for (const again of Object.values(ENDS)) again();
    assert.equal(stops, 1);
  });

test('the held pointer, other keys and a change of height do not stop it', () => {
  const off = hold();
  fire(view, 'pointerdown', { pointerId: 7 });
  fire(view, 'keydown', { key: 'a' });
  view.innerHeight = 700;
  fire(view, 'resize');
  fire(page, 'visibilitychange');
  assert.equal(stops, 0);
  off();
});

test('Escape that stops something does nothing else', () => {
  const off = hold();
  assert.equal(fire(view, 'keydown', { key: 'Escape' }).defaultPrevented, true);
  off();
});

test('selected words are not dragged along while a block is held', () => {
  const off = hold();
  assert.equal(fire(view, 'dragstart').defaultPrevented, true);
  assert.equal(stops, 0);
  off();
  assert.equal(fire(view, 'dragstart').defaultPrevented, false);
});
