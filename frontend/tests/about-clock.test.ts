import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

type Clock = typeof import('../src/infra/about-clock.ts');
const START = 1_700_000_000_000;
let clock: Clock;
let tick = 0;
let day = START;
let copies = 0;
Object.defineProperty(performance, 'now', { value: () => tick, configurable: true });
Date.now = () => day;
const pass = (ms: number) => {
  tick += ms;
  day += ms;
};
const sleep = (ms: number) => (day += ms);
const near = (a: number | null, b: number, by: number) => assert.ok(a !== null && Math.abs(a - b) <= by, `${a} is not ${b}`);

const fresh = async () => {
  tick = 1000;
  day = START;
  clock = (await import(`../src/infra/about-clock.ts?c=${copies++}`)) as Clock;
};
beforeEach(fresh);

const answer = (now: number, took = 20) => {
  const asked = clock.rightNow();
  pass(took);
  clock.hear(asked, now);
  return { asked, answered: clock.rightNow() };
};

test('before the server said its time nothing is known', () => {
  assert.equal(clock.serverTime(clock.rightNow()), null);
  answer(Number.NaN);
  assert.equal(clock.serverTime(clock.rightNow()), null);
  assert.equal(clock.orderOf(null, { age: 5, now: 10 }), 'unsure');
  assert.equal(clock.orderOf({ first: 1, last: 2 }, { age: 5 }), 'unsure');
});

test('a moment is told in server time to within the answer that told it', () => {
  answer(5_000_000);
  pass(60_000);
  const { first, last } = clock.serverTime(clock.rightNow())!;
  near(first, 5_060_000, 40);
  near(last, 5_060_020, 40);
  assert.equal(clock.orderOf({ first, last }, { age: 1000, now: 5_060_000 }), 'after');
  assert.equal(clock.orderOf({ first, last }, { age: 1000, now: 5_062_000 }), 'before');
  assert.equal(clock.orderOf({ first, last }, { age: 1000, now: 5_061_005 }), 'unsure');
});

test('sleep or a changed clock leaves the latest time open until the next answer', async () => {
  for (const by of [3_600_000, -3_600_000]) {
    await fresh();
    answer(5_000_000);
    pass(1000);
    sleep(by);
    pass(1000);
    const typed = clock.rightNow();
    const open = clock.serverTime(typed)!;
    near(open.first, 5_002_000, 40);
    assert.equal(open.last, null);
    assert.equal(clock.orderOf(open, { age: 0, now: 9_000_000 }), 'unsure');
    pass(1000);
    answer(5_003_000);
    near(clock.serverTime(typed)!.last, 5_002_000, 40);
  }
});

test('an edit of this page is told by the age alone when the api does not say its time', () => {
  const typed = clock.rightNow();
  pass(1000);
  const { asked, answered } = answer(Number.NaN);
  assert.equal(clock.orderNow(typed, { age: 5000, asked, answered }), 'after');
  assert.equal(clock.orderNow(typed, { age: 500, asked, answered }), 'before');
  assert.equal(clock.orderNow(typed, { age: 1010, asked, answered }), 'unsure');
});

test('what was written while the computer slept after the edit is newer', () => {
  answer(5_000_000);
  const typed = clock.rightNow();
  sleep(7_200_000);
  const asked = clock.rightNow();
  pass(20);
  const answered = clock.rightNow();
  assert.equal(clock.orderNow(typed, { age: 3_600_000, now: 12_200_000, asked, answered }), 'before');
  assert.equal(clock.orderNow(typed, { age: 3_600_000, asked, answered }), 'unsure');
});
