import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, composeHere, composeInTwo, html, joinSteps, open, pick, picked, press, redo, takeOut, text, undo, type Spot } from './fake-editor.ts';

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

const OWN_LETTER: [letter: string, steps: string[]][] = [
  ['n', ['n', 'に', 'にほ', '日本']],
  ['c', ['c', 'ch', 'cha', '茶']],
  ['ㅎ', ['ㅎ', '하', '한']],
  ['a', ['a', 'an', 'and']],
  ['k', ['n', 'に', '日本']]
];

for (const [letter, steps] of OWN_LETTER)
  test(`one undo of ${steps.at(-1)} composed over a picked ${letter} takes nothing before it`, () => {
    open('tea moon');
    pick([0, 8]);
    press('insertText', ` ${letter}`);
    pick([0, 9], [0, 10]);
    composeHere(...steps);
    const words = `tea moon ${steps.at(-1)}`;
    const end: Spot = [0, words.length];
    for (let time = 0; time < 2; time += 1) {
      undo([0, 9]);
      assert.equal(text(), `tea moon ${letter}`);
      assert.deepEqual(picked(), [
        [0, 9],
        [0, 10]
      ]);
      undo([0, 8]);
      assert.equal(text(), 'tea moon');
      redo([0, 10]);
      assert.equal(text(), `tea moon ${letter}`);
      redo(end);
      assert.equal(text(), words);
    }
  });

for (const [what, md, from] of [
  ['in another place', 'tea n moon', 10],
  ['over the same letter and undone', 'tea n moon', 4]
] as const)
  test(`one undo of words pasted over their first letter takes one step after they were composed ${what}`, () => {
    open(md);
    pick([0, from], [0, from === 4 ? 5 : from]);
    composeHere('n', 'に', '日本');
    if (from === 4) undo([0, 4]);
    const was = text();
    pick([0, 10 - Number(from === 4)]);
    press('insertText', '!');
    const typed = text();
    pick([0, 4], [0, 5]);
    press('insertText', '日本');
    const pasted = text();
    assert.notEqual(pasted, typed);
    undo([0, 4]);
    assert.equal(text(), typed);
    undo([0, 4]);
    assert.equal(text(), was);
    redo([0, 4]);
    assert.equal(text(), typed);
    redo([0, 4]);
    assert.equal(text(), pasted);
  });

test('a word composed and undone does not count when its letter is typed and pasted over there', () => {
  open('{lg|summer days}\n\nwinter nights');
  const [half = '', left = ''] = ['n', '日本'].map((words) => html().replace('winter', `<span data-size="lg">${words}</span>winter`));
  pick([1, 0]);
  composeInTwo(['n', half], ['日本', left], [1, 2]);
  undo([1, 0]);
  assert.equal(text(), '{lg|summer days}\n\nwinter nights');
  pick([1, 0]);
  press('insertHTML', '<span data-size="lg">n</span>');
  assert.equal(html(), half);
  box().innerHTML = half;
  pick([1, 0], [1, 1]);
  press('insertText', '日本');
  assert.equal(html(), left);
  undo([1, 0]);
  assert.equal(html(), half);
});

for (const [what, more] of [
  ['a letter typed and deleted after it', false],
  ['a letter typed, deleted, brought back and followed by another', true]
] as const)
  test(`a composed word taken back in two steps leaves no first letter behind after ${what}`, () => {
    open('{lg|summer days}\n\nwinter nights');
    const was = html();
    const [half = '', left = ''] = ['n', '日本'].map((words) => was.replace('winter', `<span data-size="lg">${words}</span>winter`));
    pick([1, 0]);
    composeInTwo(['n', half], ['日本', left], [1, 2]);
    pick([1, 15]);
    press('insertText', '!');
    takeOut('deleteContentBackward', [1, 15], [1, 16]);
    assert.equal(html(), left);
    undo([1, 16]);
    if (more) {
      pick([1, 16]);
      press('insertText', 'x');
      undo([1, 16]);
    }
    undo([1, 15]);
    assert.equal(html(), left);
    undo([1, 0]);
    assert.equal(html(), was);
    redo([1, 2]);
    assert.equal(html(), left);
  });

for (const [look, md] of [
  ['bold', 'one two\n\n**six ten**'],
  ['italic', 'one two\n\n*six ten*'],
  ['struck', '**one two**\n\n~~six ten~~']
] as const)
  test(`undo of a letter after enter over the break before a ${look} line leaves the enter for the next undo`, () => {
    const [from, to, start, typed]: Spot[] = [[0, 7], [1, 0], [1, 0], [1, 1]];
    open(md);
    const was = html();
    pick(from, to);
    assert.equal(press('insertParagraph'), false);
    assert.equal(html(), was);
    assert.deepEqual(picked(), [start, start]);
    press('insertText', 'q');
    const left = html();
    assert.notEqual(left, was);
    for (let time = 0; time < 3; time += 1) {
      undo(start);
      assert.equal(html(), was);
      assert.deepEqual(picked(), [start, start]);
      if (time === 1) {
        undo(start, [1, 7]);
        assert.deepEqual(picked(), [from, to]);
        redo(start);
        assert.deepEqual(picked(), [start, start]);
      }
      redo(typed);
      assert.equal(html(), left);
      assert.deepEqual(picked(), [typed, typed]);
    }
    undo(start);
    undo(start, [1, 7]);
    assert.equal(html(), was);
    assert.deepEqual(picked(), [from, to]);
  });

test('undo of a letter typed over picked letters after enter over a break leaves the enter for the next undo', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Chrome' } });
  try {
    open('one two\n\n**six ten**');
    const was = html();
    pick([0, 7], [1, 0]);
    press('insertParagraph');
    pick([1, 0], [1, 3]);
    press('insertText', 'q');
    for (let time = 0; time < 3; time += 1) {
      undo([1, 0], [1, 3]);
      assert.equal(html(), was);
      assert.deepEqual(picked(), [
        [1, 0],
        [1, 3]
      ]);
      redo([1, 1]);
    }
    undo([1, 0], [1, 3]);
    undo([1, 0], [1, 7]);
    assert.equal(html(), was);
    assert.deepEqual(picked(), [
      [0, 7],
      [1, 0]
    ]);
  } finally {
    Object.defineProperty(globalThis, 'navigator', real);
  }
});

for (const [agent, md, ...left] of [
  ['Chrome', 'one two\n\nsix ten', [0, 7]],
  ['Safari', 'one two\n\n**six ten**', [1, 0], [1, 3]]
] as [string, string, ...Spot[]][])
  test(`${agent}: the enter over a break and the letter after it, one step there, pick the break again at undo, redo, undo`, (t) => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
    t.after(() => Object.defineProperty(globalThis, 'navigator', real));
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: agent } });
    open(md);
    const was = html();
    pick([0, 7], [1, 0]);
    press('insertParagraph');
    press('insertText', 'q');
    joinSteps();
    undo(...left);
    redo([1, 1]);
    undo(...left);
    assert.equal(html(), was);
    assert.deepEqual(picked(), [
      [0, 7],
      [1, 0]
    ]);
  });

const SIGNS = { fox: '🦊', flag: '🇫🇷', family: '👨‍👩‍👧', 'dark thumb': '👍🏿', 'key cap': '1️⃣' };

for (const [name, sign] of Object.entries(SIGNS))
  test(`a caret the undo or redo leaves inside a ${name} goes behind it`, () => {
    const end = 4 + sign.length;
    for (let left = 5; left < end; left += 1) {
      open(`ab d${sign}efg`);
      const was = html();
      pick([0, end + 3]);
      press('insertText', 'x');
      undo([0, left]);
      assert.equal(html(), was);
      assert.deepEqual(picked(), [
        [0, end],
        [0, end]
      ]);
      redo([0, left]);
      assert.deepEqual(picked(), [
        [0, end],
        [0, end]
      ]);
    }
  });

test('a caret the undo leaves beside an emoji or inside joined letters stays there', () => {
  for (const [words, left] of [
    ['ab d🦊efg', 4],
    ['ab d🦊efg', 6],
    ['🦊🦊', 2],
    ['cafe\u0301s', 4],
    ['\u0915\u094d\u0937\u093f', 2]
  ] as const) {
    open(words);
    pick([0, words.length]);
    press('insertText', 'x');
    undo([0, left]);
    assert.deepEqual(picked(), [
      [0, left],
      [0, left]
    ]);
  }
});
