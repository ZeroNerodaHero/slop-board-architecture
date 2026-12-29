import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { GLIDE_MS, pullStopsGlide } = await import('../src/infra/keyboard.ts');

type Mocks = { mock: { method: (on: Performance, name: 'now', run: () => number) => unknown } };

function glides(t: Mocks) {
  const clock = { now: 5000 };
  t.mock.method(performance, 'now', () => clock.now);
  const stops: ScrollToOptions[] = [];
  const el = { scrollTop: 700, scrollTo: (to: ScrollToOptions) => void stops.push(to) } as unknown as HTMLElement;
  const pull = pullStopsGlide({ current: clock.now });
  const at = (...ys: number[]) => ({ touches: ys.map((clientY) => ({ clientY })) });
  return { clock, stops, down: (...ys: number[]) => pull.down(at(...ys)), moved: (...ys: number[]) => pull.moved(at(...ys), el) };
}

test('a finger that pulls the text back stops the glide once, where it is', (t) => {
  const { clock, stops, down, moved } = glides(t);
  clock.now += 60;
  down(300);
  for (const y of [306, 311, 340, 500]) moved(y);
  assert.deepEqual(stops, [{ top: 700, behavior: 'instant' }]);
  down(300);
  moved(400);
  assert.equal(stops.length, 1, 'a later pull is an ordinary one');
});

test('a tap, a finger that shakes and a swipe to the newest line let the glide run', (t) => {
  const { clock, stops, down, moved } = glides(t);
  clock.now += 60;
  down(300);
  for (const y of [304, 296, 303]) moved(y);
  down(300);
  for (const y of [280, 200, 100]) moved(y);
  assert.equal(stops.length, 0);
  moved(120);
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
  down(300, 400);
  moved(400, 500);
  clock.now += GLIDE_MS + 1;
  down(300);
  moved(400);
  assert.equal(stops.length, 0);
});
