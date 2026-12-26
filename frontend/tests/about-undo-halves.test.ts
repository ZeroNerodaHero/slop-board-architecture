import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { box, firstHalf, happen, html, nextFrame, open, pick, picked, press, redo, text, undo } from './fake-editor.ts';

const MD = 'summer days\n\n{lg|winter nights}\n\nthe end';
const GLUED = '<p>summer days<span data-size="lg">winter nights</span></p><p>the end</p>';
let was = '';
let words: ReturnType<typeof picked> = [];

beforeEach(() => {
  open(MD);
  was = html();
  pick([0, 11], [1, 0]);
  words = picked();
  assert.equal(press('insertParagraph'), false);
  assert.equal(html(), was);
});

test('undo waits with the save until both halves of the enter are back', () => {
  firstHalf(true, [0, 0]);
  assert.equal(html(), GLUED);
  assert.equal(text(), MD);
  nextFrame();
  assert.equal(html(), was);
  assert.equal(text(), MD);
  assert.deepEqual(picked(), words);
});

test('redo waits for its second half too', () => {
  undo([0, 0]);
  firstHalf(false, [1, 0]);
  assert.equal(html(), GLUED);
  assert.equal(text(), MD);
  nextFrame();
  assert.equal(html(), was);
  assert.equal(text(), MD);
});

for (const [name, type, about] of [
  ['a key pressed', 'keydown', { key: 'Shift' }],
  ['a key let go', 'keyup', { key: 'Shift' }],
  ['leaving the text', 'focusout', {}]
] as const)
  test(`${name} finishes the undo before the next frame`, () => {
    firstHalf(true, [0, 0]);
    happen(type, about);
    assert.equal(html(), was);
    nextFrame();
    assert.equal(html(), was);
  });

test('the second half is left out when the text has changed since', () => {
  firstHalf(true, [0, 0]);
  const other = GLUED.replace('the end', 'the ends');
  box().innerHTML = other;
  nextFrame();
  assert.equal(html(), other);
  assert.equal(text(), 'summer days{lg|winter nights}\n\nthe ends');
});

test('the undo after an undone enter takes back one step, not two', () => {
  open('summer days{lg|winter nights}\n\nthe en');
  pick([1, 6]);
  press('insertText', 'd');
  assert.equal(html(), GLUED);
  pick([0, 11]);
  press('insertParagraph');
  pick([0, 11], [1, 0]);
  press('insertParagraph');
  undo([0, 0]);
  assert.equal(html(), was);
  undo([0, 11]);
  assert.equal(html(), GLUED);
  assert.equal(text(), 'summer days{lg|winter nights}\n\nthe end');
});

test('an enter where the lines were joined again is one step of its own', () => {
  pick([1, 0]);
  assert.equal(press('deleteContentBackward'), false);
  assert.equal(html(), GLUED);
  press('insertParagraph');
  assert.equal(html(), was);
  undo([0, 11]);
  assert.equal(html(), GLUED);
  assert.equal(text(), 'summer days{lg|winter nights}\n\nthe end');
  undo([1, 0]);
  assert.equal(html(), was);
});

test('redo of a join does not follow an enter that was undone before it', () => {
  undo([0, 0]);
  pick([1, 0]);
  assert.equal(press('deleteContentBackward'), false);
  pick([1, 7]);
  press('insertText', 'k');
  undo([1, 7]);
  undo([1, 0]);
  assert.equal(html(), was);
  redo([0, 0]);
  assert.equal(html(), GLUED);
  assert.deepEqual(picked(), [
    [0, 11],
    [0, 11]
  ]);
});
