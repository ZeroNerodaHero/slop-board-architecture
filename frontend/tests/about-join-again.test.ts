import assert from 'node:assert/strict';
import { test } from 'node:test';

import { html, open, pick, picked, press, redo, takeOut, text, undo } from './fake-editor.ts';

const { keepSplit } = await import('../src/infra/about-lines.ts');

const THREE = 'alpha words\n\nbeta words\n\ngamma words';
const TEXTS = [THREE, '- alpha\n- beta\n- gamma', '> alpha\n\n> beta\n\n> gamma', '{lg|alpha}\n\n{lg|beta}\n\n{lg|gamma}'];
const ROUNDS = 20;

const caretAt = (line: number) => [
  [line, 0],
  [line, 0]
];

for (const md of TEXTS)
  for (const [what, lines, back] of [
    ['enter and backspace', 1, true],
    ['three enters and three backspaces', 3, true],
    ['enter and delete', 1, false]
  ] as const)
    test(`${what} again and again at the start of a line leave ${JSON.stringify(md)} as it was`, () => {
      open(md);
      const was = html();
      for (let round = 1; round <= ROUNDS; round += 1) {
        pick([1, 0]);
        for (let i = 0; i < lines; i += 1) {
          press('insertParagraph');
          pick([i + 2, 0]);
        }
        for (let i = lines; i > 0; i -= 1) {
          pick([back ? i + 1 : i, 0]);
          assert.equal(press(back ? 'deleteContentBackward' : 'deleteContentForward'), false, `round ${round}`);
        }
        assert.equal(html(), was, `round ${round}`);
        assert.equal(text(), md, `round ${round}`);
        assert.deepEqual(picked(), caretAt(1), `round ${round}`);
      }
    });

test('a join undone, redone and done again many times leaves the text as it was', () => {
  open(THREE);
  const was = html();
  pick([1, 0]);
  press('insertParagraph');
  const split = html();
  for (let round = 1; round <= ROUNDS; round += 1) {
    pick([2, 0]);
    assert.equal(press('deleteContentBackward'), false, `round ${round}`);
    assert.equal(html(), was, `round ${round}`);
    undo([0, 0]);
    assert.equal(html(), split, `round ${round}`);
    redo([0, 0]);
    assert.equal(html(), was, `round ${round}`);
    undo([0, 0]);
    assert.equal(html(), split, `round ${round}`);
  }
});

test('the same split is kept once, in the place of the newest', () => {
  const split = (first: string, after = 0) => ({ first, second: 'two', whole: `${first} two`, after });
  const splits = [split('one'), split('six')];
  for (let i = 0; i < 1000; i += 1) keepSplit(splits, split('one'));
  assert.deepEqual(splits, [split('six'), split('one')]);
  keepSplit(splits, split('one', 3));
  assert.deepEqual(splits, [split('six'), split('one'), split('one', 3)]);
});

const BREAK: [[number, number], [number, number]] = [
  [0, 3],
  [1, 0]
];

for (const md of ['- one\n\ntwo', 'one\n\n> two', '1. one\n\n**two**'])
  for (const [what, inputType, from] of [
    ['backspace', 'deleteContentBackward', BREAK[1]],
    ['delete', 'deleteContentForward', BREAK[0]]
  ] as const)
    test(`the undo of a ${what} the browser made at a line's edge puts the caret back in ${JSON.stringify(md)}`, () => {
      open(md);
      const was = html();
      for (let round = 1; round <= 3; round += 1) {
        pick([...from]);
        assert.equal(takeOut(inputType, ...BREAK), true, `round ${round}`);
        assert.notEqual(html(), was, `round ${round}`);
        undo(...BREAK);
        assert.equal(html(), was, `round ${round}`);
        assert.deepEqual(picked(), [from, from], `round ${round}`);
      }
      redo([0, 3]);
      undo(...BREAK);
      assert.deepEqual(picked(), [from, from]);
    });

test('a break picked by hand and deleted by the browser is picked again by its undo', () => {
  open('- one\n\ntwo');
  pick(...BREAK);
  assert.equal(takeOut('deleteContentBackward', ...BREAK), true);
  undo(...BREAK);
  assert.deepEqual(picked(), BREAK);
});

test('the undo of a deleted word leaves the word picked', () => {
  open('- one\n\ntwo');
  pick([1, 3]);
  assert.equal(takeOut('deleteWordBackward', [1, 0], [1, 3]), true);
  undo([1, 0], [1, 3]);
  assert.deepEqual(picked(), [
    [1, 0],
    [1, 3]
  ]);
});
