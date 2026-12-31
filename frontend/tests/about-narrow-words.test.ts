import assert from 'node:assert/strict';
import { test } from 'node:test';

import { atOnce, settleLater, settleWords, type Steps } from '../src/shared-components/about/narrow-words.ts';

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
