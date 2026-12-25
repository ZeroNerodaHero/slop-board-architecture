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

const stepBack = () => {
  answer(5_000_000);
  pass(1000);
  answer(4_996_000);
  pass(1000);
  return clock.rightNow();
};

test('a moment after the server clock stepped back has no server time', () => {
  assert.equal(clock.serverTime(stepBack()), null);
});

test('an edit after the server clock stepped back is not called newer than a later save', () => {
  const typed = stepBack();
  pass(3000);
  const asked = clock.rightNow();
  pass(20);
  const answered = clock.rightNow();
  assert.equal(clock.orderNow(typed, { age: 1000, now: 5_000_000, asked, answered }), 'unsure');
});

test('a kept time whose earliest is past its latest orders nothing', () => {
  const crossed = { first: 5_002_000, last: 4_997_000 };
  assert.equal(clock.orderOf(crossed, { age: 1000, now: 5_000_000 }), 'unsure');
  assert.equal(clock.orderOf(crossed, { age: 1000, now: 5_010_000 }), 'unsure');
});

test('answers in whole milliseconds that miss each other by less than one still tell the time', () => {
  answer(5_000_000, 0);
  pass(0.6);
  answer(5_000_000, 0);
  const typed = clock.rightNow();
  const span = clock.serverTime(typed)!;
  near(span.first, 5_000_000, 1);
  near(span.last, 5_000_000, 1);
  assert.equal(clock.orderOf(span, { age: 1000, now: 5_000_000 }), 'after');
  assert.equal(clock.orderOf(span, { age: 0, now: 5_001_000 }), 'before');
});

test('a kept time that starts past the time of the answer orders nothing', () => {
  assert.equal(clock.orderOf({ first: 5_060_000, last: 5_060_040 }, { age: 1000, now: 5_000_000 }), 'unsure');
  assert.equal(clock.orderOf({ first: 5_060_000, last: null }, { age: 1000, now: 5_000_000 }), 'unsure');
});

test('a kept time that starts after the save and before the answer is newer', () => {
  assert.equal(clock.orderOf({ first: 5_059_988, last: 5_060_020 }, { age: 1000, now: 5_060_000 }), 'after');
});

test('a kept time from before the server clock stepped forward is older', () => {
  assert.equal(clock.orderOf({ first: 5_000_000, last: 5_000_040 }, { age: 1000, now: 5_060_000 }), 'before');
});

test('two times one millisecond apart are not put in an order', () => {
  const at = 5_000_000;
  const orders = [-2, -1, 0, 1, 2].map((by) => clock.orderOf({ first: at + by, last: at + by }, { age: 1000, now: at + 1000 }));
  assert.deepEqual(orders, ['before', 'unsure', 'unsure', 'unsure', 'after']);
});

test('a sleep of a few seconds leaves the latest time open too', () => {
  answer(5_000_000);
  pass(1000);
  sleep(3000);
  const typed = clock.rightNow();
  assert.equal(clock.serverTime(typed)!.last, null);
  assert.equal(clock.orderOf(clock.serverTime(typed), { age: 0, now: 5_003_000 }), 'unsure');
});

test('a steady clock that runs a little fast or slow for hours does not decide', async () => {
  for (const off of [1e-4, -1e-4]) {
    await fresh();
    answer(5_000_000, 0);
    const hours = 36_000_000;
    pass(hours);
    const really = Math.round(5_000_000 + hours * (1 + off));
    const { first, last } = clock.serverTime(clock.rightNow())!;
    assert.ok(first <= really && last! >= really);
    for (const by of [-1000, 1000]) assert.equal(clock.orderOf({ first, last }, { age: 0, now: really + by }), 'unsure');
  }
});

let moved = 0;
const serverNow = () => 5_000_000 + tick + moved;
const ask = (writtenAt = serverNow(), took = 20) => {
  const asked = clock.rightNow();
  pass(took / 2);
  const now = serverNow();
  pass(took / 2);
  clock.hear(asked, now);
  return { age: now - writtenAt, now, asked, answered: clock.rightNow() };
};
const stepped = async (by: number, heard: boolean) => {
  await fresh();
  moved = 0;
  ask();
  pass(10_000);
  const early = clock.rightNow();
  pass(10_000);
  moved = by;
  if (heard) ask();
  pass(10_000);
  return early;
};
const STEPS = [-3_600_000, -60_000, -4000, -300, 300, 4000, 60_000, 3_600_000];

test('a step of the server clock that was heard still leaves an edit after a later save newer', async () => {
  for (const by of STEPS) {
    await stepped(by, true);
    const other = serverNow();
    pass(1000);
    const late = clock.rightNow();
    pass(1000);
    assert.deepEqual([by, clock.orderNow(late, ask(other))], [by, 'after']);
  }
});

test('a press is newer than what was there before it, whatever the server clock did', async () => {
  for (const by of STEPS) {
    await stepped(by, false);
    const other = serverNow();
    pass(1000);
    ask(other);
    pass(1000);
    const pressed = clock.rightNow();
    assert.deepEqual([by, clock.orderNow(pressed, ask(other))], [by, 'after']);
  }
});

test('an edit from before a step of the server clock is never called newer than a save after it', async () => {
  for (const by of STEPS)
    for (const heard of [true, false]) {
      const early = await stepped(by, heard);
      const other = serverNow();
      pass(1000);
      assert.notEqual(clock.orderNow(early, ask(other)), 'after', `${by} ${heard}`);
    }
});

test('a save and an edit between two answers with a step of the server clock between them have no order', async () => {
  for (const by of [59_700, -60_000]) {
    await fresh();
    moved = 0;
    ask();
    pass(3000);
    const typed = clock.rightNow();
    moved = -300;
    pass(200);
    const other = serverNow();
    pass(200);
    moved = by;
    pass(200);
    assert.deepEqual([by, clock.orderNow(typed, ask(other))], [by, 'unsure']);
  }
});

test('a kept edit is not called newer once the server clock went back against the clock of the device', () => {
  const typed = { first: 5_010_000, last: 5_010_020 };
  const day = START + 10_000;
  const read = (now: number, age: number, at: number) => ({ age, now, asked: { day: at, tick: 1 }, answered: { day: at + 40, tick: 41 } });
  assert.equal(clock.orderOf(typed, read(5_040_000, 40_000, START + 40_000), day), 'after');
  assert.equal(clock.orderOf(typed, read(5_025_000, 22_000, START + 40_000), day), 'unsure');
  assert.equal(clock.orderOf(typed, read(5_025_000, 10_000, START + 40_000), day), 'before');
  assert.equal(clock.orderOf(typed, read(5_025_000, 40_000, START + 40_000), day), 'after');
  assert.equal(clock.orderOf(typed, read(5_055_000, 40_000, START + 40_000), day), 'before');
  assert.equal(clock.orderOf(typed, read(5_055_000, 50_000, START + 40_000), day), 'after');
  assert.equal(clock.orderOf(typed, read(5_025_000, 22_000, START + 40_000)), 'after');
});

test('one press is enough when another device saved shortly before the server clock went back', async () => {
  for (const by of [-300, -4000, -60_000, -3_600_000])
    for (const ago of [100, 1500, 10_000]) {
      await fresh();
      moved = 0;
      ask();
      pass(20_000);
      const other = serverNow();
      pass(ago);
      moved = by;
      pass(1000);
      const typed = clock.rightNow();
      pass(700);
      assert.equal(clock.orderNow(typed, ask(other)), 'unsure', `${by} ${ago}`);
      for (let press = 0; press < 3; press++) {
        pass(1500);
        const pressed = clock.rightNow();
        assert.equal(clock.orderNow(pressed, ask(other)), 'after', `${by} ${ago} ${press}`);
      }
    }
});

test('an edit from before a save that the server clock dates ahead is never called newer', async () => {
  for (const by of [-4000, -60_000, -3_600_000])
    for (const heard of [true, false]) {
      await fresh();
      moved = 0;
      ask();
      pass(5000);
      const early = clock.rightNow();
      pass(5000);
      if (heard) ask();
      const other = serverNow();
      pass(500);
      moved = by;
      for (let look = 0; look < 3; look++) {
        pass(500);
        assert.notEqual(clock.orderNow(early, ask(other)), 'after', `${by} ${heard} ${look}`);
      }
    }
});
