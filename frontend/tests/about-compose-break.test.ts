import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { box, composeHere, happen, html, joinSteps, open, pick, picked, press, redo, text, undo, type Spot } from './fake-editor.ts';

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

const IN_LINE: [name: string, md: string, from: Spot, to: Spot, left: string, steps?: string[]][] = [
  ['one space', 'one two', [0, 3], [0, 4], 'one日本two'],
  ['one letter', 'one two', [0, 0], [0, 1], '日本ne two'],
  ['a whole line', 'one two\n\nend', [0, 0], [0, 7], '日本\n\nend'],
  ['a word in a list line', '- one two', [0, 4], [0, 7], '- one 日本'],
  ['a word in a sized line', '{lg|one two}', [0, 4], [0, 7], '{lg|one 日本}'],
  ['a word that is given up', 'one two six', [0, 4], [0, 7], 'one six', ['n', '']]
];

const BROWSERS: [string, string][] = [
  ['chromium', CHROME],
  ['safari', SAFARI]
];

for (const [name, md, from, to, left, steps, agent, inside] of IN_LINE.flatMap(([a, b, c, d, e, f = JAPANESE]) => BROWSERS.map(([g, h]) => [a, b, c, d, e, f, h, g] as const)))
  test(`${inside}: undo of a word composed over ${name} picks what was picked before`, () => {
    browser(agent);
    open(md);
    const was = html();
    pick(from, to);
    composeHere(...steps);
    const now = html();
    assert.equal(text(), left);
    for (let time = 0; time < 2; time += 1) {
      undo(from, [from[0], from[1] + 2]);
      assert.equal(html(), was);
      assert.deepEqual(picked(), [from, to]);
      redo([0, 0]);
      assert.equal(html(), now);
      const caret: Spot = [from[0], from[1] + steps.at(-1)!.length];
      assert.deepEqual(picked(), [caret, caret]);
    }
  });

test('chromium: a letter typed after the composed word goes back first, then the word with its pick', () => {
  open('one two');
  pick([0, 3], [0, 4]);
  composeHere(...JAPANESE);
  press('insertText', 's');
  undo([0, 5]);
  assert.deepEqual(picked(), [[0, 5], [0, 5]]);
  undo([0, 3], [0, 5]);
  assert.equal(text(), 'one two');
  assert.deepEqual(picked(), [[0, 3], [0, 4]]);
});

for (const [what, steps, inside, agent] of [
  ['a word composed', JAPANESE, ...BROWSERS[0]!],
  ['a word composed', JAPANESE, ...BROWSERS[1]!],
  ['a word given up', ['n', ''], ...BROWSERS[0]!],
  ['a word given up', ['n', ''], ...BROWSERS[1]!]
] as const)
  test(`${inside}: undo of ${what} at a caret inside a line puts the caret back`, () => {
    browser(agent);
    open('one two');
    pick([0, 3]);
    composeHere(...steps);
    undo([0, 3], [0, 5]);
    assert.equal(text(), 'one two');
    assert.deepEqual(picked(), [[0, 3], [0, 3]]);
  });

test('chromium: an undo that takes enter back with the word composed after it picks no letters', () => {
  open('one two');
  pick([0, 4]);
  press('insertParagraph');
  pick([1, 0]);
  composeHere(...JAPANESE);
  assert.equal(text(), 'one\n\n日本two');
  joinSteps();
  undo([0, 4], [0, 6]);
  assert.equal(text(), 'one two');
  assert.deepEqual(picked(), [[0, 4], [0, 4]]);
});

test('a caret the undo gives back is left alone after composing at the end of a line', () => {
  for (const [, agent] of BROWSERS) {
    browser(agent);
    open('one two');
    pick([0, 7]);
    composeHere(...JAPANESE);
    undo([0, 1], [0, 2]);
    assert.equal(text(), 'one two');
    assert.deepEqual(picked(), [[0, 1], [0, 2]]);
  }
});

for (const [what, steps] of [
  ['composed', JAPANESE],
  ['given up', ['n', 'に', '']]
] as const) {
  for (const [name, md] of [
    ['a plain line', 'one two'],
    ['the first of two lines', 'one two\n\nend'],
    ['a list line', '- one two']
  ])
    test(`undo of a word ${what} with another look at the end of ${name} picks no letters`, () => {
      const real = document.queryCommandState;
      open(md!);
      pick([0, 7]);
      try {
        document.queryCommandState = (name) => name === 'bold';
        composeHere(...steps);
      } finally {
        document.queryCommandState = real;
      }
      undo([0, 0], [0, 2]);
      assert.equal(text(), md);
      assert.deepEqual(picked(), [
        [0, 7],
        [0, 7]
      ]);
    });

  for (const [name, md, from, to] of [
    ['two plain lines', 'one\n\ntwo', [0, 1], [1, 1]],
    ['two list lines', '- one\n- two', [0, 1], [1, 1]],
    ['three lines', 'one\n\nmid\n\ntwo', [0, 1], [2, 1]],
    ['a soft new line', 'one\ntwo six', [0, 1], [0, 5]],
    ['a soft new line in a sized line', '{lg|one}\n{lg|two six}', [0, 1], [0, 5]]
  ] as [string, string, Spot, Spot][])
    test(`undo of a word ${what} over ${name} with letters on both sides picks what was picked before`, () => {
      open(md);
      const was = html();
      pick(from, to);
      composeHere(...steps);
      assert.notEqual(html(), was);
      undo(from, [0, 3]);
      if (html() !== was) undo(from, [0, 3]);
      assert.equal(html(), was);
      assert.deepEqual(picked(), [from, to]);
    });
}
