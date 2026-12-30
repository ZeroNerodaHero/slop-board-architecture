import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { fingerInGlide, GLIDE_MS } = await import('../src/infra/keyboard.ts');

type Mocks = { mock: { method: (on: Performance, name: 'now', run: () => number) => unknown }; after: (run: () => void) => void };

const END = 2900;

function glides(t: Mocks) {
  const clock = { now: 5000 };
  t.mock.method(performance, 'now', () => clock.now);
  let next: (() => void) | null = null;
  const real = { ask: globalThis.requestAnimationFrame, drop: globalThis.cancelAnimationFrame };
  globalThis.requestAnimationFrame = (run) => {
    next = () => run(clock.now);
    return 1;
  };
  globalThis.cancelAnimationFrame = () => void (next = null);
  t.after(() => {
    globalThis.requestAnimationFrame = real.ask;
    globalThis.cancelAnimationFrame = real.drop;
  });
  const stops: ScrollToOptions[] = [];
  const at = { scrollTop: 700, isConnected: true, scrollTo: (to: ScrollToOptions) => void stops.push(to) };
  const el = at as unknown as HTMLElement;
  const glide = { current: { at: clock.now, to: END } };
  const finger = fingerInGlide(glide);
  const touches = (ys: number[]) => ({ touches: ys.map((clientY) => ({ clientY })) });
  const left = { times: 0 };
  const frames = (...tops: number[]) => {
    for (const top of tops) {
      at.scrollTop = top;
      clock.now += 16;
      const run = next;
      next = null;
      run?.();
    }
  };
  return { clock, stops, glide, at, left, frames, watched: () => next !== null, down: (...ys: number[]) => finger.down(touches(ys), el, () => void (left.times += 1)), moved: (...ys: number[]) => finger.moved(touches(ys), el) };
}

const STANDS = Array.from({ length: 10 }, () => 700);

test('a finger that pulls the text back stops the glide once, where it is', (t) => {
  const { clock, stops, down, moved } = glides(t);
  clock.now += 60;
  down(300);
  assert.deepEqual([306, 311, 340, 500].map((y) => moved(y)), [false, true, false, false]);
  assert.deepEqual(stops, [{ top: 700, behavior: 'instant' }]);
  down(300);
  assert.equal(moved(400), false);
  assert.equal(stops.length, 1, 'a later pull is an ordinary one');
});

test('a tap, a finger that shakes and a swipe to the newest line let the glide run', (t) => {
  const { clock, stops, down, moved } = glides(t);
  clock.now += 60;
  down(300);
  for (const y of [304, 296, 303]) assert.equal(moved(y), false);
  down(300);
  for (const y of [280, 200, 100]) assert.equal(moved(y), false);
  assert.equal(stops.length, 0);
  assert.equal(moved(120), true);
  assert.equal(stops.length, 1, 'turned round in the same swipe');
});

test('a pull after a tap in the same glide stops it', (t) => {
  const { clock, stops, down, moved } = glides(t);
  clock.now += 60;
  down(300);
  clock.now += 200;
  down(300);
  moved(320);
  assert.equal(stops.length, 1);
});

test('two fingers, or a finger once the glide is over, stop nothing', (t) => {
  const { clock, stops, down, moved } = glides(t);
  assert.equal(down(300, 400), true);
  moved(400, 500);
  clock.now += GLIDE_MS + 1;
  assert.equal(down(300), false);
  moved(400);
  assert.equal(stops.length, 0);
});

test('a glide that runs on under the finger keeps the chat at its newest line', (t) => {
  const { left, frames, watched, down } = glides(t);
  down(300);
  frames(700, 700, 1100, 1900, 2600, 2890, END, ...STANDS.map(() => END));
  assert.equal(left.times, 0);
  assert.equal(watched(), false);
});

test('a glide the browser ends under the finger lets go of the newest line, once', (t) => {
  const { left, frames, down } = glides(t);
  down(300);
  frames(690, 850, 850, 850);
  assert.equal(left.times, 0);
  frames(850, 850, 850, 850, 850, 850);
  assert.equal(left.times, 1);
});

test('a pull, a new press or a chat that is gone ends the look at the glide', (t) => {
  const one = glides(t);
  one.down(300);
  one.moved(340);
  one.frames(...STANDS);
  assert.equal(one.left.times, 0, 'pulled');
  one.glide.current = { at: one.clock.now, to: END };
  one.down(300);
  one.glide.current = { at: one.clock.now + 5, to: END };
  one.frames(...STANDS);
  assert.equal(one.left.times, 0, 'pressed again');
  one.down(300);
  one.at.isConnected = false;
  one.frames(...STANDS);
  assert.equal(one.left.times, 0, 'gone');
});
