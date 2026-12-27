import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, composeHere, html, joinSteps, open, pick, picked, press, redo, text, undo, type Spot } from './fake-editor.ts';

const UNDONE: [name: string, md: string, at: Spot, beside: number][] = [
  ['the only line', 'one two', [0, 7], 1],
  ['the last line', 'one\n\ntwo', [1, 3], 2],
  ['the first of two lines', 'one\n\ntwo', [0, 3], 1],
  ['a bold line', '**one two**', [0, 7], 1],
  ['a quote', '> one two', [0, 7], 1],
  ['a list', '- one\n- two\n\nend', [1, 3], 1]
];

for (const [name, md, at, beside] of UNDONE)
  test(`undo of enter and a letter at the end of ${name} puts the caret back in the line`, () => {
    open(md);
    pick(at);
    press('insertParagraph');
    pick([at[0] + 1, 0]);
    press('insertText', 'x');
    joinSteps();
    undo([-1, beside]);
    assert.equal(text(), md);
    assert.deepEqual(picked(), [at, at]);
  });

test('a caret the undo leaves in a line, before the lines or beside a break with no line stays there', () => {
  for (const spot of [
    [1, 1],
    [-1, 0]
  ] as Spot[]) {
    open('one\n\ntwo');
    pick([1, 3]);
    press('insertText', 'x');
    undo(spot);
    assert.deepEqual(picked(), [spot, spot]);
  }
  for (const lines of ['<br><p>one</p>', '<p>one</p><br>']) {
    open('one');
    box().innerHTML = lines;
    pick([0, 3]);
    press('insertText', 'x');
    undo([-1, 1]);
    assert.deepEqual(picked(), [
      [-1, 1],
      [-1, 1]
    ]);
  }
});

const INSIDE: [name: string, md: string, from: Spot, to?: Spot][] = [
  ['the middle of a line', 'one two', [0, 3]],
  ['the middle of a word', 'one two', [0, 5]],
  ['the middle of a bold line', '**one two**', [0, 3]],
  ['the middle of a list line', '- one\n- two six\n\nend', [1, 3]],
  ['the middle of a quote', '> one two', [0, 3]],
  ['letters picked in a line', 'one two', [0, 2], [0, 5]],
  ['a pick from one line into the next', 'one\n\ntwo', [0, 1], [1, 1]]
];

for (const [name, md, from, to = from] of INSIDE)
  test(`undo of enter and letters over ${name} puts the caret or the pick back`, () => {
    open(md);
    const was = html();
    pick(from, to);
    press('insertParagraph');
    const line = from[0] + 1;
    pick([line, 0]);
    press('insertText', 'x');
    joinSteps();
    press('insertText', 'y');
    joinSteps();
    for (let time = 0; time < 2; time += 1) {
      undo([0, 0]);
      assert.equal(html(), was);
      assert.deepEqual(picked(), [from, to]);
      redo([line, 2]);
      assert.deepEqual(picked(), [
        [line, 2],
        [line, 2]
      ]);
    }
  });

test('undo of enter and a composed word puts the caret back in the middle of the line', () => {
  for (const steps of [['n', 'に', '日本'], ['n', '']]) {
    open('one two');
    pick([0, 3]);
    press('insertParagraph');
    pick([1, 0]);
    composeHere(...steps);
    joinSteps();
    undo([0, 0], [0, 2]);
    assert.equal(text(), 'one two');
    assert.deepEqual(picked(), [
      [0, 3],
      [0, 3]
    ]);
  }
});
