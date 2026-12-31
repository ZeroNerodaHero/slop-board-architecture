import assert from 'node:assert/strict';
import { test } from 'node:test';

import { atOnce, onResize, settleInTurns, settleLater, settleSome, settleSoon, settleWords, type Steps } from '../src/shared-components/about/narrow-words.ts';

function* block(name: string, rounds: number, log: string[]): Steps<string> {
  for (let i = 0; i < rounds; i++) {
    log.push(`read ${name}`);
    yield 'write';
    log.push(`write ${name}`);
    yield 'read';
  }
  return name;
}

function* job(name: string, rounds: number, log: string[]): Steps {
  yield* block(name, rounds, log);
}

test('waiting blocks read together and then write together', () => {
  const log: string[] = [];
  for (const [name, rounds] of [['a', 2], ['b', 1], ['c', 2]] as const) settleLater(job(name, rounds, log));
  assert.deepEqual(log, []);
  settleWords();
  assert.deepEqual(log, ['read a', 'read b', 'read c', 'write a', 'write b', 'write c', 'read a', 'read c', 'write a', 'write c']);
  settleWords();
  assert.equal(log.length, 10);
});

test('waiting blocks are settled without being asked, before the next task', async () => {
  const log: string[] = [];
  settleLater(job('a', 1, log));
  await Promise.resolve();
  assert.deepEqual(log, ['read a', 'write a']);
});

test('one block at once gives its answer', () => {
  const log: string[] = [];
  assert.equal(atOnce(block('a', 2, log)), 'a');
  assert.deepEqual(log, ['read a', 'write a', 'read a', 'write a']);
});

test('a block that fails leaves no other block half done', () => {
  const log: string[] = [];
  const held = function* (): Steps {
    try {
      yield 'write';
      yield 'read';
      log.push('went on');
    } finally {
      log.push('put back');
    }
  };
  const broken = function* (): Steps {
    yield 'write';
    throw new Error('no room');
  };
  settleLater(held());
  settleLater(broken());
  assert.throws(settleWords, /no room/);
  assert.deepEqual(log, ['put back']);
  settleLater(job('a', 1, log));
  settleWords();
  assert.deepEqual(log, ['put back', 'read a', 'write a']);
});

test('after a change of width a page settles in turns, and a block waits only once', (t) => {
  const frames: (() => void)[] = [];
  globalThis.requestAnimationFrame = (run) => frames.push(() => run(0));
  t.after(() => Reflect.deleteProperty(globalThis, 'requestAnimationFrame'));
  const log: number[] = [];
  let ms = 0;
  const jobs = Array.from({ length: 30 }, (_, i) =>
    function* (): Steps {
      log.push(i);
      ms += 0.5;
      yield 'read';
    }
  );
  for (const job of [...jobs, ...jobs]) settleSoon(job);
  settleSome(() => ms);
  assert.deepEqual(log, jobs.slice(0, 12).map((_, i) => i));
  assert.equal(frames.length, 1);
  settleSoon(jobs[0]!);
  settleWords();
  assert.deepEqual(log, [...jobs.keys(), 0]);
  frames.shift()!();
  assert.equal(log.length, 31);
  assert.equal(frames.length, 0);
});

test('a block of many pieces takes a turn of its own', (t) => {
  const frames: (() => void)[] = [];
  globalThis.requestAnimationFrame = (run) => frames.push(() => run(0));
  t.after(() => Reflect.deleteProperty(globalThis, 'requestAnimationFrame'));
  const log: string[] = [];
  let ms = 0;
  const slow = (name: string) =>
    function* (): Steps {
      log.push(name);
      ms += 20;
      yield 'read';
    };
  for (const [name, weight] of [['a', 1], ['b', 13], ['c', 30], ['d', 6], ['e', 6], ['f', 1]] as const) settleSoon(slow(name), weight);
  const turns: string[] = [];
  const turn = () => turns.push(log.splice(0).join(''));
  settleSome(() => ms);
  turn();
  for (let i = 0; i < 4; i++) {
    settleSome(() => ms);
    turn();
  }
  assert.deepEqual(turns, ['a', 'b', 'c', 'de', 'f']);
  frames.shift()!();
  assert.equal(frames.length, 0);
});

test('long texts settle in turns from the start, and the others all at once', async (t) => {
  const frames: (() => void)[] = [];
  globalThis.requestAnimationFrame = (run) => frames.push(() => run(0));
  t.after(() => Reflect.deleteProperty(globalThis, 'requestAnimationFrame'));
  const log: string[] = [];
  const slow = (i: number) =>
    function* (): Steps {
      log.push(`long ${i}`);
      const until = performance.now() + 2;
      while (performance.now() < until);
      yield 'read';
    };
  for (let i = 0; i < 20; i++) settleInTurns(slow(i));
  settleLater(job('a', 1, log));
  await Promise.resolve();
  assert.deepEqual(log.slice(0, 12), Array.from({ length: 12 }, (_, i) => `long ${i}`));
  assert.deepEqual(log.slice(12), ['read a', 'write a']);
  frames.shift()!();
  assert.equal(log.length, 22);
  assert.equal(frames.length, 0);
});

test('before a height is read every watched block is asked for its width', () => {
  class Told {
    observe() {}
    unobserve() {}
  }
  Object.assign(globalThis, { ResizeObserver: Told });
  try {
    const log: string[] = [];
    const [cell, words, gone] = [{}, {}, {}] as Element[];
    const steps = () => job('a', 1, log);
    const stops = [cell!, words!].map((one) => onResize(one, () => settleSoon(steps)));
    onResize(gone!, () => log.push('gone'))();
    settleWords();
    assert.deepEqual(log, ['read a', 'write a']);
    for (const stop of stops) stop();
    settleWords();
    assert.equal(log.length, 2);
  } finally {
    Reflect.deleteProperty(globalThis, 'ResizeObserver');
  }
});
