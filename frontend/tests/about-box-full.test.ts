import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MD_MAX } from '../src/infra/about-blocks.ts';
import { BOX_FULL, END_LEFT_OUT } from '../src/infra/about-finish.ts';
import { composeHere, open, paste, pick, press, resize, takeOut, text, told, undo } from './fake-editor.ts';

const words = (n: number) => 'a'.repeat(n);
const at = (letters: number) => pick([0, letters]);

test('the words are short', () => {
  assert.equal(BOX_FULL, 'box is full');
  assert.equal(END_LEFT_OUT, 'box is full, the end was left out');
  assert.ok(END_LEFT_OUT.split(' ').length <= 8);
});

test('a paste that fits says nothing', () => {
  open(words(10));
  at(10);
  paste(words(MD_MAX - 10));
  assert.equal(text().length, MD_MAX);
  assert.deepEqual(told, []);
});

test('a paste over the limit is told, and the undo of it ends the notice', () => {
  open(words(10));
  at(10);
  paste('b'.repeat(MD_MAX));
  assert.equal(text(), words(10) + 'b'.repeat(MD_MAX - 10));
  assert.deepEqual(told, ['words']);
  undo([0, 10]);
  assert.equal(text(), words(10));
  assert.deepEqual(told, ['words', null]);
});

test('signs that need protecting fill the box sooner, and that is told too', () => {
  open('a');
  at(1);
  paste('\\'.repeat(MD_MAX - 1));
  assert.ok(text().length <= MD_MAX);
  assert.deepEqual(told, ['words']);
});

test('each cut paste is told, also one that finds no room at all', () => {
  open(words(MD_MAX - 2));
  at(MD_MAX - 2);
  paste('bbbb');
  at(MD_MAX);
  paste('cccc');
  assert.equal(text(), `${words(MD_MAX - 2)}bb`);
  assert.deepEqual(told, ['words', 'words']);
});

test('only empty lines left out of a paste are not told', () => {
  open(words(MD_MAX - 3));
  at(MD_MAX - 3);
  paste('bbb\n\n');
  assert.equal(text(), `${words(MD_MAX - 3)}bbb`);
  assert.deepEqual(told, []);
});

test('typing on at the limit is told once, and again after there was room', () => {
  open(words(MD_MAX));
  at(MD_MAX);
  for (const letter of 'bcd') press('insertText', letter);
  press('insertParagraph');
  assert.equal(text(), words(MD_MAX));
  assert.deepEqual(told, ['words']);
  takeOut('deleteContentBackward', [0, MD_MAX - 1], [0, MD_MAX]);
  assert.deepEqual(told, ['words', null]);
  at(MD_MAX - 1);
  press('insertText', 'b');
  press('insertText', 'c');
  assert.equal(text(), `${words(MD_MAX - 1)}b`);
  assert.deepEqual(told, ['words', null, 'words']);
});

test('a drop over the limit is told', () => {
  open(words(MD_MAX - 2));
  at(MD_MAX - 2);
  press('insertFromDrop', 'bbbb');
  assert.equal(text(), `${words(MD_MAX - 2)}bb`);
  assert.deepEqual(told, ['words']);
});

test('a composed word over the limit is told once', () => {
  open(words(MD_MAX - 2));
  at(MD_MAX - 2);
  composeHere('b', 'bbbb');
  assert.deepEqual(told, ['words']);
});

test('a size that has no room is told without words about an end', () => {
  open(words(MD_MAX));
  pick([0, 0], [0, 5]);
  resize(4);
  assert.equal(text(), words(MD_MAX));
  assert.deepEqual(told, ['look']);

  open(words(MD_MAX - 3));
  pick([0, 0], [0, 5]);
  resize(4);
  at(MD_MAX - 3);
  press('insertText', 'b');
  assert.equal(text(), `${words(MD_MAX - 3)}b`);
  assert.deepEqual(told, ['look', null]);
});

test('the undo of a cut paste over picked words ends the notice, though the box is as full as before', () => {
  open(words(MD_MAX));
  pick([0, 5], [0, 9]);
  paste('bbbbb');
  assert.deepEqual([text().length, told], [MD_MAX, ['words']]);
  undo([0, 5], [0, 9]);
  assert.equal(text(), words(MD_MAX));
  assert.deepEqual(told, ['words', null]);
});

test('letters typed over a pick from one line into a larger one are told when they do not fit', () => {
  const [above, below] = [words(4999), 'c'.repeat(MD_MAX - 5007)];
  open(`${above}\n\n{lg|c${below}}`);
  assert.equal(text().length, MD_MAX);
  pick([0, 4999], [1, 1]);
  press('insertText', 'b'.repeat(9));
  assert.equal(text(), `${above}bbb{lg|${below}}`);
  assert.deepEqual(told, ['words']);
});
