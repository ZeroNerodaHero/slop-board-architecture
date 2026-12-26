import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, joinSteps, open, pick, picked, press, text, undo, type Spot } from './fake-editor.ts';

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
