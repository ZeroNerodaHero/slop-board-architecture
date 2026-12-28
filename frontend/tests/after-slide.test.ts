import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { afterSlide } = await import('../src/infra/after-slide.ts');

const settled = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};
const slide = (transitionProperty = 'transform') => {
  const ready = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  return { transitionProperty, playState: 'running', ready: ready.promise, finished: finished.promise, starts: ready.resolve, ends: finished.resolve, breaks: () => finished.reject(new Error('cancelled')) };
};
let running: object[] = [];
let asked: unknown[][] = [];
let gone = 0;
const panel = { getAnimations: (...how: unknown[]) => (asked.push(how), running) } as unknown as Element;
const close = () => afterSlide(panel, () => (gone += 1));

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  [running, asked, gone] = [[], [], 0];
});
afterEach(() => mock.timers.reset());

test('with nothing to slide it is over at once', () => {
  close();
  assert.equal(gone, 1);
});

test('only a slide of the panel itself counts, not its colours nor anything inside it', () => {
  running = [slide('opacity')];
  close();
  assert.equal(gone, 1);
  assert.deepEqual(asked, [[]]);
});

test('it is over when the slide ends, once', async () => {
  const out = slide();
  running = [out];
  close();
  out.starts();
  await settled();
  mock.timers.tick(900);
  assert.equal(gone, 0);
  out.ends();
  await settled();
  mock.timers.tick(5000);
  assert.equal(gone, 1);
});

test('a slide whose end never comes is over after a second, counted from its start', async () => {
  const out = slide();
  running = [out];
  close();
  mock.timers.tick(900);
  out.starts();
  await settled();
  mock.timers.tick(999);
  assert.equal(gone, 0);
  mock.timers.tick(1);
  assert.equal(gone, 1);
});

test('a slide that never starts, as in a hidden tab, is over after a second', () => {
  running = [slide()];
  close();
  mock.timers.tick(1000);
  assert.equal(gone, 1);
});

test('a slide that is broken off is over, unless another one goes on', async () => {
  const [first, second] = [slide(), slide()];
  running = [first];
  close();
  running = [second];
  first.breaks();
  await settled();
  assert.equal(gone, 0);
  running = [];
  second.breaks();
  await settled();
  assert.equal(gone, 1);
});

test('once let go, nothing ends it any more', async () => {
  for (const how of ['ends', 'breaks', 'waits'] as const) {
    const out = slide();
    running = [out];
    close()();
    if (how !== 'waits') out[how]();
    out.starts();
    await settled();
    mock.timers.tick(5000);
    assert.equal(gone, 0, how);
  }
});
