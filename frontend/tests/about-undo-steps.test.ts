import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { box, composeHere, composeInTwo, engine, firstHalf, html, joinSteps, nextFrame, open, paste, pick, picked, press, redo, show, takeOut, text, undo, type Spot } from './fake-editor.ts';

afterEach(() => {
  engine.lateAtDelete = false;
});

const JAPANESE = ['n', 'に', 'にほ', '日本'];
const LOOKS: [look: string, open: string, close: string, apart: boolean][] = [
  ['plain', '', '', false],
  ['large', '{lg|', '}', false],
  ['large bold', '{lg|**', '**}', false],
  ['linked', '[', '](https://x.example/a)', false],
  ['bold', '**', '**', true],
  ['italic', '*', '*', true],
  ['struck', '~~', '~~', true]
];
const KEYS: Record<string, () => unknown> = {
  enter: () => press('insertParagraph'),
  'shift+enter': () => press('insertLineBreak'),
  'compose 日本': () => composeHere(...JAPANESE),
  'compose and give up': () => composeHere('n', 'に', ''),
  '+': joinSteps
};
const GARBAGE: [Spot, Spot] = [[1, 0], [1, 2]];
const rowsOf = () => box().querySelectorAll('p').map((line) => line.textContent);

function shown(): string {
  const rows = rowsOf();
  const [from, to] = picked() as [Spot, Spot];
  const at = (row: number, text: string) => {
    const spots = from.join() === to.join() ? [[from, '^']] : [[from, '['], [to, ']']];
    return (spots as [Spot, string][]).reduceRight((left, [[line, spot], sign]) => (line === row ? left.slice(0, spot) + sign + left.slice(spot) : left), text);
  };
  return rows.map((row, i) => at(i, row)).join(' / ');
}

const WAS = 'summer days[ / ]winter nights';
const START = 'summer days / ^winter nights';
const K = 'summer days / k^winter nights';
const WORD = 'summer days / k日本^winter nights';
type Case = [name: string, from: Spot, to: Spot, steps: [key: string, after: string][]];
const TOGETHER: Case[] = [
  ['enter over the break and a letter in one step, then a word', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['+', K], ['compose 日本', WORD],
    ['undo', K], ['undo', WAS], ['redo', K], ['redo', WORD],
    ['undo', K], ['undo', WAS]
  ]],
  ['enter over the break, a letter and a word, all one step', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['+', K], ['compose 日本', WORD], ['+', WORD],
    ['undo', WAS], ['redo', WORD], ['undo', WAS]
  ]],
  ['a letter typed after the word came back', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['+', K], ['compose 日本', WORD],
    ['undo', K], ['redo', WORD], ['s', 'summer days / k日本s^winter nights'],
    ['undo', WORD], ['undo', K], ['undo', WAS]
  ]],
  ['a letter typed where the word was taken back', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['+', K], ['compose 日本', WORD],
    ['undo', K], ['s', 'summer days / ks^winter nights'], ['undo', K], ['undo', WAS]
  ]],
  ['two words after enter and a letter', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['+', K], ['compose 日本', WORD], ['compose 日本', 'summer days / k日本日本^winter nights'],
    ['undo', WORD], ['undo', K], ['undo', WAS]
  ]],
  ['a word given up after enter and a letter', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['+', K], ['compose and give up', K],
    ['undo', K], ['undo', WAS]
  ]]
];
const APART: Case[] = [
  ['enter over the break, a letter and a word, three steps', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['compose 日本', WORD],
    ['undo', K], ['undo', START], ['undo', WAS], ['redo', START], ['redo', K], ['redo', WORD],
    ['undo', K], ['undo', START], ['undo', WAS]
  ]],
  ['a letter typed after the word came back, each a step', [0, 11], [1, 0], [
    ['enter', START], ['k', K], ['compose 日本', WORD],
    ['undo', K], ['redo', WORD], ['s', 'summer days / k日本s^winter nights'],
    ['undo', WORD], ['undo', K], ['undo', START], ['undo', WAS]
  ]]
];
const ALWAYS: Case[] = [
  ['enter over the break and a word', [0, 11], [1, 0], [
    ['enter', START], ['compose 日本', 'summer days / 日本^winter nights'],
    ['undo', START], ['undo', WAS], ['redo', START], ['redo', 'summer days / 日本^winter nights'],
    ['undo', START], ['undo', WAS]
  ]],
  ['shift+enter and a word in one step', [1, 0], [1, 0], [
    ['shift+enter', START], ['compose 日本', 'summer days / 日本^winter nights'], ['+', 'summer days / 日本^winter nights'],
    ['undo', START], ['redo', 'summer days / 日本^winter nights'], ['undo', START]
  ]]
];

const wordsIn = (row: string) => row.split('日本').length;

function act(key: string, after: string, was: string) {
  const line = after.split(' / ').findIndex((row) => row.includes('^'));
  const caret: Spot = [line, line < 0 ? 0 : after.split(' / ')[line]!.indexOf('^')];
  if (key === 'redo') redo(caret);
  else if (key === 'undo') undo(...(after === WAS || wordsIn(was) > wordsIn(after) ? GARBAGE : [caret]));
  else if (KEYS[key]) KEYS[key]();
  else press('insertText', key);
}

for (const [look, before, behind, apart] of LOOKS)
  for (const [name, from, to, steps] of [...(apart ? APART : TOGETHER), ...ALWAYS])
    test(`${name}, before a ${look} line: each undo and redo shows a step that was there`, () => {
      const md = `summer days\n\n${before}winter nights${behind}`;
      open(md);
      pick(from, to);
      for (const [i, [key, after]] of steps.entries()) {
        act(key, after, shown());
        assert.equal(shown(), after, `after step ${i + 1}, ${key}`);
      }
      assert.equal(text(), md);
    });

for (const [look, before, behind] of LOOKS)
  test(`a letter typed somewhere else after enter over the break before a ${look} line goes back alone`, () => {
    open(`summer days\n\n${before}winter nights${behind}`);
    pick([0, 11], [1, 0]);
    press('insertParagraph');
    pick([1, 6]);
    press('insertText', 'k');
    undo([1, 6]);
    assert.equal(shown(), 'summer days / winter^ nights');
    undo(...GARBAGE);
    assert.equal(shown(), WAS);
  });

test('safari: an undo that takes the enter and the letter together before a bold line picks the break', () => {
  open('summer days\n\n**winter nights**');
  pick([0, 11], [1, 0]);
  press('insertParagraph');
  press('insertText', 'k');
  joinSteps();
  for (let time = 0; time < 2; time += 1) {
    undo([1, 0], [1, 13]);
    assert.equal(shown(), WAS);
    redo([1, 1]);
    assert.equal(shown(), K);
  }
});

for (const [how, put] of [
  ['', () => press('insertText', '日本')],
  [' from the clipboard', () => paste('日本')]
] as const)
  test(`one undo takes back only the word pasted${how} over a letter where the same word was composed before`, () => {
    open('tea moon');
    pick([0, 8]);
    press('insertText', ' ');
    composeHere(...JAPANESE);
    takeOut('deleteContentBackward', [0, 9], [0, 11]);
    press('insertText', 'n');
    pick([0, 9], [0, 10]);
    put();
    undo([0, 9], [0, 10]);
    assert.equal(shown(), 'tea moon [n]');
    undo([0, 9]);
    assert.equal(shown(), 'tea moon ^');
  });

test('one undo takes back only the closing star typed where a word with it was composed before', () => {
  open('tea');
  pick([0, 3]);
  press('insertText', ' ');
  composeHere('*日本', '*日本*');
  takeOut('deleteContentBackward', [0, 7], [0, 8]);
  pick([0, 7]);
  press('insertText', '*');
  undo([0, 7]);
  assert.equal(shown(), 'tea *日本^');
});

test('a new text with the same words knows nothing of a break deleted in the text before', () => {
  const md = 'summer days\n\n{lg|winter nights}';
  open(md);
  pick([0, 11], [1, 0]);
  assert.equal(press('deleteContentBackward'), false);
  show('tea');
  show(md);
  firstHalf(true, [1, 13]);
  assert.equal(shown(), 'summer days / winter nights^');
});

test('a letter typed while a composed word is half taken back is a step of its own', () => {
  open('tea');
  pick([0, 3]);
  press('insertText', ' ');
  const was = html();
  composeInTwo(['n', was.replace('</p>', 'n</p>')], ['日本', was.replace('</p>', '日本</p>')], [0, 6]);
  firstHalf(true, [0, 5]);
  press('insertText', 'k');
  nextFrame();
  assert.equal(shown(), 'tea nk^');
  undo([0, 5]);
  assert.equal(shown(), 'tea n^');
});

test('safari: letters picked and typed over after the undo of an enter and a letter are picked again', () => {
  open('summer days\n\n**winter nights**');
  pick([0, 11], [1, 0]);
  press('insertParagraph');
  press('insertText', 'k');
  joinSteps();
  undo([1, 0], [1, 13]);
  assert.equal(shown(), WAS);
  pick([1, 0], [1, 6]);
  press('insertText', 's');
  undo([1, 0], [1, 6]);
  assert.equal(shown(), 'summer days / [winter] nights');
});

test('a word is taken back whole when the undo before it took a letter, its delete and another letter', () => {
  open('{lg|summer days}\n\nwinter nights');
  const was = html();
  const [half = '', whole = ''] = ['n', '日本'].map((words) => was.replace('winter', `<span data-size="lg">${words}</span>winter`));
  pick([1, 0]);
  composeInTwo(['n', half], ['日本', whole], [1, 2]);
  pick([1, 15]);
  press('insertText', '!');
  takeOut('deleteContentBackward', [1, 15], [1, 16]);
  joinSteps();
  press('insertText', '?');
  joinSteps();
  for (let time = 0; time < 2; time += 1) {
    undo([1, 15]);
    assert.equal(html(), whole);
    undo([1, 0]);
    assert.equal(html(), was);
    redo([1, 2]);
    assert.equal(html(), whole);
    redo([1, 16]);
    assert.equal(shown(), 'summer days / 日本winter nights?^');
  }
});

test('a thousand letters typed after enter over the break keep its step', () => {
  open('summer days\n\n{lg|winter nights}');
  pick([0, 11], [1, 0]);
  press('insertParagraph');
  for (let i = 0; i < 1000; i += 1) {
    press('insertText', 'k');
    joinSteps();
  }
  undo(...GARBAGE);
  assert.equal(shown(), WAS);
});

test('an undo that takes a deleted line break and a word after it puts the caret where the break was deleted', () => {
  open('summer days\n\n> winter nights');
  const was = html();
  pick([1, 0]);
  assert.equal(takeOut('deleteContentBackward', [0, 11], [1, 0]), true);
  assert.notEqual(html(), was);
  pick([0, 5]);
  composeHere(...JAPANESE);
  joinSteps();
  undo([0, 11], [1, 0]);
  assert.equal(html(), was);
  assert.deepEqual(picked(), [
    [1, 0],
    [1, 0]
  ]);
});

const BOTH: [Spot, Spot] = [[0, 0], [1, 13]];
const JOINED = 'summer days^winter nights';
const DELETED: [how: string, key: string, from: Spot, to: Spot, back: string][] = [
  ['backspace', 'deleteContentBackward', [1, 0], [1, 0], START],
  ['delete', 'deleteContentForward', [0, 11], [0, 11], 'summer days^ / winter nights'],
  ['backspace over the picked break', 'deleteContentBackward', [0, 11], [1, 0], WAS]
];

for (const late of [true, false])
  for (const [look, before, behind] of LOOKS)
    for (const [how, key, from, to, back] of DELETED) {
      if (from !== to && from[0] !== to[0] && !before.startsWith('{')) continue;
      test(`${how} before a ${look} line, told ${late ? 'after the write as safari does' : 'during the write'}: undo and redo put the caret back`, () => {
        const md = `summer days\n\n${before}winter nights${behind}`;
        engine.lateAtDelete = late;
        open(md);
        pick(from, to);
        assert.equal(press(key, null, [[0, 11], [1, 0]]), false);
        assert.equal(shown(), JOINED);
        for (let time = 0; time < 2; time += 1) {
          undo(...BOTH);
          assert.equal(shown(), back);
          assert.equal(text(), md);
          redo([0, 24]);
          assert.equal(shown(), JOINED);
        }
        press('insertText', 'k');
        assert.equal(shown(), 'summer daysk^winter nights');
        undo([0, 11]);
        assert.equal(shown(), JOINED);
        undo(...BOTH);
        assert.equal(shown(), back);
        if (from[0] === to[0]) {
          press('insertText', 'k');
          assert.equal(shown(), back.replace('^', 'k^'));
        }
      });
    }

test('safari: two joins, each told after its write, are undone and redone one by one', () => {
  engine.lateAtDelete = true;
  open('{lg|one}\n\n{lg|two}\n\n{lg|six}');
  pick([2, 0]);
  press('deleteContentBackward', null, [[1, 3], [2, 0]]);
  pick([1, 0]);
  press('deleteContentBackward', null, [[0, 3], [1, 0]]);
  assert.equal(shown(), 'one^twosix');
  undo([0, 0], [1, 6]);
  assert.equal(shown(), 'one / ^twosix');
  undo([1, 0], [2, 3]);
  assert.equal(shown(), 'one / two / ^six');
  redo([1, 6]);
  assert.equal(shown(), 'one / two^six');
  redo([0, 9]);
  assert.equal(shown(), 'one^twosix');
});

const LOVE = 'we **love** summer days';

for (const late of [true, false])
  test(`the space behind a bold word and the caret come back at every undo and redo, told ${late ? 'after' : 'during'} the write`, () => {
    engine.lateAtDelete = late;
    open(LOVE);
    pick([0, 7]);
    press('insertParagraph');
    for (let time = 0; time < 3; time += 1) {
      pick([0, 7], [1, 0]);
      assert.equal(press('deleteContentBackward', null, [[0, 7], [1, 0]]), false);
      for (const again of [true, false]) {
        assert.equal(text(), LOVE);
        assert.equal(shown(), 'we love^ summer days');
        undo([0, 0], [1, 12]);
        assert.equal(shown(), 'we love / ^ summer days');
        if (again) redo([0, 19]);
      }
    }
    pick([1, 0]);
    press('insertText', 'k');
    assert.equal(shown(), 'we love / k^ summer days');
    undo([0, 0], [1, 12]);
    assert.equal(shown(), 'we love / ^ summer days');
  });
