import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closeFirst, type Fault, LIST, listRead, NOTHING_TOLD, plusGone, pressed, spoken, tell, type Told, UPLOAD, uploadTurn } from '../src/app/explore/emote-notices.ts';

const fault = (about: string, notice: string, unseen = true): Fault => ({ about, line: notice, notice, unseen });
const after = (faults: Fault[], placeless = false) => faults.reduce((now, one) => tell(now, one, placeless), NOTHING_TOLD);
const words = ({ plus, notices }: Told) => [plus?.notice ?? null, notices.map((one) => one.notice)];
const a = fault('a', 'rename a');
const b = fault('b', 'delete b');
const list = fault(LIST, 'emotes');
const upload = fault(UPLOAD, 'upload');

test('failures are told in the order they came, one after ok on the other', () => {
  let now = after([a, list, upload, b]);
  for (const left of [['emotes', 'upload', 'delete b'], ['upload', 'delete b'], ['delete b'], []]) {
    now = closeFirst(now, true);
    assert.deepEqual(words(now), [null, left]);
  }
});

test('a newer failure takes the place of a waiting one about the same thing, never of the one that is up', () => {
  assert.deepEqual(words(after([a, fault('a', 'delete a')])), [null, ['rename a', 'delete a']]);
  assert.deepEqual(words(after([b, a, list, upload, fault('a', 'delete a')])), [null, ['delete b', 'delete a', 'emotes', 'upload']]);
  assert.deepEqual(words(after([b, list, upload, fault(LIST, 'emotes 2'), fault(UPLOAD, 'upload 2')])), [null, ['delete b', 'emotes 2', 'upload 2']]);
});

test('the words that are up are not told a second time', () => {
  assert.deepEqual(words(after([list, list])), [null, ['emotes']]);
  assert.deepEqual(words(after([a, fault('a', 'delete a'), a])), [null, ['rename a', 'delete a']]);
});

test('with the plus in view the words stand there, unless a notice is up', () => {
  const seen = fault('a', 'rename a', false);
  assert.deepEqual(words(after([seen])), ['rename a', []]);
  assert.deepEqual(words(after([seen], true)), [null, ['rename a']]);
  assert.deepEqual(words(after([seen, upload])), ['rename a', ['upload']]);
  assert.deepEqual(words(after([upload, seen])), [null, ['upload', 'rename a']]);
  assert.deepEqual(words(plusGone(after([seen]))), [null, ['rename a']]);
});

test('at ok the last one waiting goes to the plus when that is in view, a change only if it was in view as it failed', () => {
  const seen = fault('b', 'delete b', false);
  assert.deepEqual(words(closeFirst(after([a, list]), false)), ['emotes', []]);
  assert.deepEqual(words(closeFirst(after([a, list, b]), false)), [null, ['emotes', 'delete b']]);
  assert.deepEqual(words(closeFirst(after([a, seen]), false)), ['delete b', []]);
  assert.deepEqual(words(closeFirst(after([a, seen]), true)), [null, ['delete b']]);
  assert.deepEqual(words(closeFirst(after([a, b]), false)), [null, ['delete b']]);
  assert.deepEqual(words(closeFirst(after([a, upload]), false)), [null, ['upload']]);
});

test('words that go to the plus at ok are quiet first, those that fail with it in view are not', () => {
  const closed = closeFirst(after([a, list]), false);
  assert.deepEqual([closed.plus?.hushed, spoken(closed).plus?.hushed, words(spoken(closed))], [true, false, ['emotes', []]]);
  assert.equal(after([fault('a', 'rename a', false)]).plus?.hushed, undefined);
  assert.equal(closeFirst(after([fault('a', 'rename a', false), upload]), false).plus?.hushed, undefined);
});

test('a list that is read, a next upload and a next press end what they answer', () => {
  assert.deepEqual(words(listRead(after([a, list, b]), true)), [null, ['rename a', 'delete b']]);
  assert.deepEqual(words(listRead(after([list]), true)), [null, ['emotes']]);
  const atPlus = after([fault(LIST, 'emotes', false)]);
  assert.deepEqual([words(listRead(atPlus, true)), words(listRead(atPlus, false)), words(uploadTurn(atPlus))], [[null, []], ['emotes', []], [null, []]]);
  assert.deepEqual(words(uploadTurn(after([a, list, b]))), [null, ['rename a', 'delete b']]);
  assert.deepEqual(words(pressed(after([b, a, list, upload]), 'a')), [null, ['delete b', 'emotes', 'upload']]);
  assert.deepEqual(words(pressed(after([a, b]), 'a')), [null, ['delete b']]);
});
