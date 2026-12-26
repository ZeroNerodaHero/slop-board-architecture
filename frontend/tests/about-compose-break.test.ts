import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { box, composeHere, happen, html, open, pick, picked, press, redo, text, undo, type Spot } from './fake-editor.ts';

const browser = (userAgent: string) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } });
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';
const JAPANESE = ['n', 'に', 'にほ', '日本'];
const linesOf = () => box().querySelectorAll('p,li').map((line) => line.textContent).join('|');

beforeEach(() => void browser(CHROME));

const BREAKS: [name: string, md: string, from: Spot, to: Spot, joined: string, left: string][] = [
  ['two plain lines', 'one\n\ntwo', [0, 3], [1, 0], 'onetwo', 'one日本two'],
  ['a list line and a line', '- one\n\ntwo', [0, 3], [1, 0], 'onetwo', '- one日本two'],
  ['two sized lines', '{lg|one}\n\n{lg|two}', [0, 3], [1, 0], 'onetwo', '{lg|one日本two}'],
  ['three lines', 'one\n\nmid\n\ntwo', [0, 3], [2, 0], 'onetwo', 'one日本two'],
  ['a break and the letter before it', 'one\n\ntwo', [0, 2], [1, 0], 'ontwo', 'on日本two'],
  ['a break and the letter after it', 'one\n\ntwo', [0, 3], [1, 1], 'onewo', 'one日本wo']
];

for (const [name, md, from, to, joined, left] of BREAKS) {
  test(`chromium: composing over ${name} joins the lines before the first letter`, () => {
    open(md);
    pick(from, to);
    happen('compositionstart', { data: '' });
    assert.equal(linesOf(), joined);
  });

  test(`chromium: a word composed over ${name} goes back and comes again in one step`, () => {
    open(md);
    const was = html();
    pick(from, to);
    composeHere(...JAPANESE);
    const now = html();
    assert.equal(text(), left);
    undo([0, 0]);
    assert.equal(html(), was);
    assert.equal(text(), md);
    assert.deepEqual(picked(), [from, to]);
    redo([0, 0]);
    assert.equal(html(), now);
    assert.equal(text(), left);
    undo([0, 0]);
    assert.equal(html(), was);
    assert.deepEqual(picked(), [from, to]);
  });

  test(`chromium: composing given up over ${name} goes back in one step`, () => {
    open(md);
    const was = html();
    pick(from, to);
    composeHere('n', 'に', '');
    assert.equal(linesOf(), joined);
    undo([0, 0]);
    assert.equal(html(), was);
    assert.equal(text(), md);
  });
}

test('chromium: a letter typed after the composed word goes back alone', () => {
  open('one\n\ntwo');
  const was = html();
  pick([0, 3], [1, 0]);
  composeHere(...JAPANESE);
  const word = html();
  press('insertText', 's');
  assert.equal(text(), 'one日本stwo');
  undo([0, 5]);
  assert.equal(html(), word);
  undo([0, 0]);
  assert.equal(html(), was);
});

test('chromium: composing at a caret, inside one line or over letters on both sides takes nothing out first', () => {
  for (const [md, from, to] of [
    ['one\n\ntwo', [0, 3], [0, 3]],
    ['one two', [0, 3], [0, 4]],
    ['one\n\ntwo', [0, 2], [1, 1]]
  ] as [string, Spot, Spot][]) {
    open(md);
    const was = html();
    pick(from, to);
    happen('compositionstart', { data: '' });
    assert.equal(html(), was);
    assert.deepEqual(picked(), [from, to]);
  }
});

test('safari: the browser takes the picked break out itself', () => {
  browser(SAFARI);
  for (const [, md, from, to] of BREAKS) {
    open(md);
    const was = html();
    pick(from, to);
    happen('compositionstart', { data: '' });
    assert.equal(html(), was);
    assert.deepEqual(picked(), [from, to]);
  }
});
