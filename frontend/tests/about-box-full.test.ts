import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MD_MAX } from '../src/infra/about-blocks.ts';
import { BOX_FULL, END_LEFT_OUT } from '../src/infra/about-finish.ts';
import { composeHere, engine, html, open, paste, pick, press, redo, resize, takeOut, text, told, undo } from './fake-editor.ts';

const words = (n: number) => 'a'.repeat(n);
const later = () => new Promise((done) => setTimeout(done, 5));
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

test('empty lines behind the last letter that has room do not go in', () => {
  open(words(MD_MAX - 1));
  at(MD_MAX - 1);
  paste('b');
  const full = html();
  open(words(MD_MAX - 1));
  at(MD_MAX - 1);
  paste('b\n\n');
  assert.equal(html(), full);
  assert.deepEqual(told, []);
});

test('a paste of more empty lines than there is room for keeps the ones that fit', () => {
  for (const [letters, kept] of [['', 5], ['b', 4]] as const) {
    open(words(MD_MAX - 5));
    at(MD_MAX - 5);
    paste(letters + '\n'.repeat(kept));
    const some = html();
    open(words(MD_MAX - 5));
    at(MD_MAX - 5);
    paste(letters + '\n'.repeat(8));
    assert.equal(html(), some, letters);
    assert.deepEqual(told, [], letters);
  }
});

test('typing on at the limit is told once, and again after there was room', () => {
  open(words(MD_MAX));
  at(MD_MAX);
  for (const letter of 'bcd') press('insertText', letter);
  press('insertParagraph');
  assert.equal(text(), words(MD_MAX));
  assert.deepEqual(told, ['typed']);
  takeOut('deleteContentBackward', [0, MD_MAX - 1], [0, MD_MAX]);
  assert.deepEqual(told, ['typed', null]);
  at(MD_MAX - 1);
  press('insertText', 'b');
  press('insertText', 'c');
  assert.equal(text(), `${words(MD_MAX - 1)}b`);
  assert.deepEqual(told, ['typed', null, 'typed']);
});

test('a break or a space in a full box leaves nothing behind, and one deletion ends the notice', () => {
  for (const [type, letter] of [['insertParagraph', null], ['insertText', ' ']] as const) {
    open(words(MD_MAX));
    at(MD_MAX);
    const full = html();
    press(type, letter);
    press(type, letter);
    assert.equal(html(), full, type);
    assert.deepEqual(told, ['typed'], type);
    takeOut('deleteContentBackward', [0, MD_MAX - 1], [0, MD_MAX]);
    assert.deepEqual(told, ['typed', null], type);
  }
});

test('a redo that fills the box again tells of a refused letter in the same words', () => {
  open(words(MD_MAX - 1));
  at(MD_MAX - 1);
  press('insertText', 'b');
  press('insertText', 'c');
  assert.deepEqual(told, ['typed']);
  undo([0, MD_MAX - 1]);
  redo([0, MD_MAX]);
  assert.deepEqual(told, ['typed', null, 'typed']);
});

test('a letter refused after a cut paste changes nothing, a cut paste after a refused letter is told', () => {
  open(words(MD_MAX - 1));
  at(MD_MAX - 1);
  paste('bb');
  at(MD_MAX);
  press('insertText', 'c');
  assert.deepEqual(told, ['words']);

  open(words(MD_MAX));
  at(MD_MAX);
  press('insertText', 'c');
  paste('bb');
  assert.deepEqual(told, ['typed', 'words']);
});

test('a composed word that goes in not at all is told like a letter', () => {
  open(words(MD_MAX));
  at(MD_MAX);
  composeHere('b', 'bb');
  assert.equal(text(), words(MD_MAX));
  assert.deepEqual(told, ['typed']);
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

test('the undo of a composed word that did not fit ends the notice', async () => {
  for (const [free, word] of [[3, 'bbbbb'], [1, 'bb'], [3, 'b'.repeat(12)]] as const) {
    open(words(MD_MAX - free));
    at(MD_MAX - free);
    composeHere('b', word);
    assert.equal(text().length, MD_MAX);
    assert.deepEqual(told, ['words']);
    undo([0, MD_MAX - free]);
    await later();
    assert.equal(text(), words(MD_MAX - free));
    assert.equal(told.at(-1), null, `${free} free, ${told}`);
    assert.ok(!told.includes('look'), `${free} free, ${told}`);
  }
});

test('a redo that fills the box again tells it again, and a deletion ends it', () => {
  open(words(10));
  at(10);
  paste('b'.repeat(MD_MAX));
  const full = text();
  undo([0, 10]);
  assert.deepEqual(told, ['words', null]);
  redo([0, MD_MAX]);
  assert.equal(text(), full);
  assert.deepEqual(told, ['words', null, 'words']);
  takeOut('deleteContentBackward', [0, MD_MAX - 1], [0, MD_MAX]);
  assert.deepEqual(told, ['words', null, 'words', null]);
});

test('a letter changed in the full box keeps the notice through undo and redo', () => {
  open(words(10));
  at(10);
  paste('b'.repeat(MD_MAX));
  pick([0, MD_MAX - 1], [0, MD_MAX]);
  press('insertText', 'x');
  assert.deepEqual(told, ['words']);
  undo([0, MD_MAX - 1], [0, MD_MAX]);
  redo([0, MD_MAX]);
  assert.ok(text().endsWith('bx'));
  assert.deepEqual(told, ['words']);
});

test('the same text put in again without a loss says nothing after a redo', () => {
  open(words(MD_MAX - 1));
  at(MD_MAX - 1);
  paste('bb');
  undo([0, MD_MAX - 1]);
  paste('b');
  assert.deepEqual(told, ['words', null]);
  undo([0, MD_MAX - 1]);
  redo([0, MD_MAX]);
  assert.equal(text(), `${words(MD_MAX - 1)}b`);
  assert.deepEqual(told, ['words', null]);
});

test('a redo to a full box that lost nothing says nothing', () => {
  open(words(10));
  at(10);
  paste('b'.repeat(MD_MAX - 10));
  undo([0, 10]);
  redo([0, MD_MAX]);
  assert.equal(text().length, MD_MAX);
  assert.deepEqual(told, []);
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

const HEAD = '## head **wolf** end';
const headed = (free: number) => `${HEAD}\n\n${words(MD_MAX - HEAD.length - 2 - free)}`;
const above = () => text().slice(0, text().indexOf('\n\na'));

const splitting = (name: string, run: () => void) =>
  test(name, () => {
    engine.splits = true;
    try {
      run();
    } finally {
      engine.splits = false;
    }
  });

splitting('a cut paste that splits a heading and shortens the saved text keeps the words, with undo and redo', () => {
  open(headed(20));
  pick([0, 7]);
  paste('alpha one\nomega two');
  assert.equal(above(), '## head **woalpha one**\n\n**omegalf end**');
  assert.equal(text().length, MD_MAX);
  assert.deepEqual(told, ['words']);
  undo([0, 7]);
  assert.ok(text() === headed(20), above());
  assert.deepEqual(told, ['words', null]);
  redo([1, 1]);
  assert.deepEqual(told, ['words', null, 'words']);
});

splitting('a cut paste with no room for its new lines in bold keeps the words, and its undo takes it back', () => {
  open(headed(19));
  pick([0, 13]);
  paste('x\ny\nz\nomega');
  assert.equal(above(), '## head **wolf** endx\n\n## y\n\n## z\n\n## o');
  assert.deepEqual(told, ['words']);
  undo([0, 13]);
  assert.ok(text() === headed(19), above());
  assert.deepEqual(told, ['words', null]);
  redo([3, 1]);
  assert.equal(above(), '## head **wolf** endx\n\n## y\n\n## z\n\n## o');
  assert.deepEqual(told, ['words', null, 'words']);
});

splitting('a paste that splits a heading and just fits is not told as cut', () => {
  open(headed(19));
  pick([0, 13]);
  paste('x\ny\nz\n!');
  assert.equal(above(), '## head **wolf** endx\n\n## y\n\n## z\n\n## !');
  assert.deepEqual(told, ['look']);
  undo([0, 13]);
  assert.deepEqual(told, ['look', null]);

  open(headed(100));
  pick([0, 7]);
  paste('alpha one\nomega two');
  assert.equal(above(), '## head **woalpha one**\n\n**omega twolf end**');
  assert.deepEqual(told, []);
});

splitting('lines pasted into a heading of a box opened over the limit are saved once they fit', () => {
  open(headed(-40));
  pick([0, 11], [1, 60]);
  paste('x\ny\nz\nomega');
  assert.ok(text() !== headed(-40), 'nothing was saved');
  assert.ok(text().length <= MD_MAX, `${text().length}`);
  assert.match(text().slice(0, 60), /x\n\n.*y.*\n\n.*z.*\n\n.*omega/);
});
