import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { box, engine, html, open, paste, pick, picked, press, redo, takeOut, text, undo } from './fake-editor.ts';

const { MD_MAX } = await import('../src/infra/about-blocks.ts');
const { firmSpace, freeSpace, holdLast, holdLone, mendSpaces } = await import('../src/shared-components/about/text-room.ts');

const browser = (name: string) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: name }, configurable: true });
const shown = () =>
  box()
    .querySelectorAll('p,li')
    .map((line) => line.textContent.replace(/\u00a0/g, ' '));
const MARKS = [
  ['**', '**'],
  ['*', '*'],
  ['~~', '~~'],
  ['{lg|', '}'],
  ['[', '](https://x.example/a)'],
  ['***', '***']
] as const;

beforeEach(() => {
  engine.splits = true;
  browser('Chrome');
});

afterEach(() => {
  engine.splits = false;
});

for (const [open_, close] of MARKS)
  for (const [where, over, below] of [
    ['', '', ''],
    ['in a middle line ', 'first\n\n', '\n\nlast'],
    ['in a list ', '- first\n- ', '\n- last']
  ] as const)
    for (const [what, end, words, left] of [
      ['two words over two', 8, 'alpha one', 'alpha one day out'],
      ['two words over three', 12, 'alpha one', 'alpha one day out'],
      ['words with a tab', 8, 'alpha\tone', 'alpha\tone day out'],
      ['emoji and a space', 8, '🎉 🎈', '🎉 🎈 day out'],
      ['words written from right to left', 8, 'שלום עולם', 'שלום עולם day out'],
      ['one word', 8, 'alpha', 'alpha day out'],
      ['two words over a part of a word', 6, 'alpha one', 'alpha oneny day out'],
      ['two words over the space too', 9, 'alpha one', 'alpha oneday out']
    ] as const)
      for (const typed of [false, true]) {
        const picks = end === 12 ? 'new tiny old' : 'new tiny';
        const md = `${over}${picks} ${open_}day${close} out${below}`;
        test(`${what} ${typed ? 'put in by a phone keyboard' : 'pasted'} ${where}keep the space in ${JSON.stringify(md)}`, () => {
          open(md);
          const line = over ? 1 : 0;
          const around = (middle: string) => (over ? ['first', middle, 'last'] : [middle]);
          pick([line, 0], [line, end]);
          if (typed) press('insertText', words);
          else paste(words);
          assert.deepEqual(shown(), around(left));
          assert.deepEqual(picked(), [
            [line, words.length],
            [line, words.length]
          ]);
          assert.ok(!html().includes('&nbsp;'), html());
          const now = text();
          for (let round = 0; round < 3; round += 1) {
            undo([line, 0], [line, end]);
            assert.deepEqual(shown(), around(`${picks} day out`));
            assert.equal(text(), md);
            redo([line, words.length]);
            assert.deepEqual(shown(), around(left));
            assert.equal(text(), now);
          }
        });
      }

for (const spaces of ['  ', '   '])
  for (const [open_, close] of MARKS)
    for (const [where, over, below] of [
      ['', '', ''],
      ['in a middle line ', 'first\n\n', '\n\nlast'],
      ['in a list ', '- first\n- ', '\n- last']
    ] as const)
      for (const words of ['alpha one', ' a b', 'alpha\tone'])
        for (const typed of [false, true]) {
          const md = `${over}new tiny${spaces}${open_}day${close} out${below}`;
          test(`${JSON.stringify(words)} ${typed ? 'put in by a phone keyboard' : 'pasted'} ${where}keep off the word behind the spaces in ${JSON.stringify(md)}`, () => {
            open(md);
            const line = over ? 1 : 0;
            const around = (middle: string) => (over ? ['first', middle, 'last'] : [middle]);
            pick([line, 0], [line, 8]);
            if (typed) press('insertText', words);
            else paste(words);
            const put = around(`${words}${spaces}day out`);
            assert.deepEqual(shown(), put);
            assert.deepEqual(picked(), [
              [line, words.length],
              [line, words.length]
            ]);
            assert.ok(!html().includes('&nbsp;'), html());
            assert.ok(!text().includes('\u00a0'), text());
            const now = text();
            for (let round = 0; round < 3; round += 1) {
              undo([line, 0], [line, 8]);
              assert.deepEqual(shown(), around(`new tiny${spaces}day out`));
              redo([line, words.length]);
              assert.deepEqual(shown(), put);
              assert.equal(text(), now);
            }
          });
        }

for (const spaces of ['  ', '   ', '     '])
  test(`${spaces.length} held spaces are plain ones again after an undo and a redo`, () => {
    open(`new tiny${spaces}**day** out`);
    const root = box() as unknown as HTMLElement;
    const was = root.innerHTML;
    const firm = new Set<Text>();
    pick([0, 0], [0, 8]);
    assert.equal(holdLone(root, getSelection()!.getRangeAt(0), 'a b', firm), true);
    const [held] = firm;
    assert.equal(held!.data, `new tiny\u00a0${spaces.slice(1)}`);
    mendSpaces(root, firm, () => root.innerHTML === was);
    assert.equal(root.innerHTML, was);
    const put = was.replace('new tiny', 'a b');
    held!.data = `a b\u00a0${spaces.slice(2)}\u00a0`;
    pick([0, 3]);
    mendSpaces(root, firm, () => root.innerHTML === put);
    assert.equal(root.innerHTML, put);
    assert.deepEqual(picked(), [
      [0, 3],
      [0, 3]
    ]);
    held!.data = `a b\u00a0${spaces.slice(2)}\u00a0`;
    const other = root.innerHTML;
    mendSpaces(root, firm, () => false);
    assert.equal(root.innerHTML, other);
    freeSpace(root, true);
    assert.equal(root.innerHTML, put);
  });

test('a line break put over a pick holds one space and leaves several alone', () => {
  for (const [spaces, held] of [
    [' ', true],
    ['  ', false]
  ] as const) {
    open(`new tiny${spaces}**day** out`);
    pick([0, 0], [0, 8]);
    assert.equal(firmSpace(box() as unknown as HTMLElement, getSelection()!.getRangeAt(0), new Set()), held);
  }
});

for (const typed of [false, true])
  test(`words ${typed ? 'put in by a phone keyboard' : 'pasted'} at the limit are cut and keep the space behind them`, () => {
    const rest = ' **day** out\n\n';
    const md = `new tiny${rest}${'z'.repeat(MD_MAX - rest.length - 9)}`;
    open(md);
    pick([0, 0], [0, 8]);
    if (typed) press('insertText', 'one two three');
    else paste('one two three');
    assert.equal(shown()[0], 'one two t day out');
    assert.ok(text().startsWith(`one two t${rest}`), text().slice(0, 40));
    undo([0, 0], [0, 8]);
    assert.equal(text(), md);
  });

test('a space typed over the first words of a line stays beside the one behind them', () => {
  open('new tiny **day** out');
  pick([0, 0], [0, 8]);
  press('insertText', ' ');
  assert.deepEqual(shown(), ['  day out']);
  undo([0, 0], [0, 8]);
  assert.deepEqual(shown(), ['new tiny day out']);
  assert.equal(text(), 'new tiny **day** out');
});

for (const [what, md, from, end, words, held] of [
  ['two words over the first ones', 'new tiny **day** out', 0, 8, 'a b', true],
  ['two spaces behind them', 'new tiny  **day** out', 0, 8, 'a b', true],
  ['three spaces behind them', 'new tiny   **day** out', 0, 8, 'a b', true],
  ['a part of two spaces picked too', 'new tiny  **day** out', 0, 9, 'a b', true],
  ['both spaces picked too', 'new tiny  **day** out', 0, 10, 'a b', false],
  ['one word', 'new tiny **day** out', 0, 8, 'a', false],
  ['a no-break space', 'new tiny **day** out', 0, 8, 'a\u00a0b', false],
  ['two lines', 'new tiny **day** out', 0, 8, 'a b\nc', false],
  ['a pick behind other words', 'we new **day** out', 3, 6, 'a b', false],
  ['nothing picked', 'new **day** out', 3, 3, 'a b', false],
  ['a marked word picked too', '*new* tiny **day** out', 0, 8, 'a b', false],
  ['a plain word behind the pick', 'new tiny day out', 0, 8, 'a b', false],
  ['nothing behind the space', 'new tiny ', 0, 8, 'a b', false]
] as const)
  test(`the space behind a pick is ${held ? '' : 'not '}held: ${what}`, () => {
    open(md);
    pick([0, from], [0, end]);
    assert.equal(holdLone(box() as unknown as HTMLElement, getSelection()!.getRangeAt(0), words, new Set()), held);
  });

for (const [open_, close] of MARKS)
  for (const spaces of [' ', '  ', '   '])
    for (const [where, over, below] of [
      ['', '', ''],
      ['in a middle line ', 'first\n\n', '\n\nlast'],
      ['in a list ', '- first\n- ', '\n- last']
    ] as const)
      for (const way of ['deleteContentBackward', 'deleteContentForward', 'deleteWordBackward', 'deleteByCut']) {
        const row = (words: string, gap = ' ') => `${over}${words}${gap}${open_}day${close} out${below}`;
        test(`${way} over the first word ${where}keeps the space for the next one in ${JSON.stringify(row('sunny', spaces))}`, () => {
          open(row('sunny', spaces));
          const line = over ? 1 : 0;
          const around = (middle: string) => (over ? ['first', middle, 'last'] : [middle]);
          pick([line, 0], [line, 5]);
          takeOut(way, [line, 0], [line, 5]);
          assert.deepEqual(shown(), around(' day out'));
          assert.ok(!text().includes('\u00a0'), text());
          press('insertText', 'alpha');
          assert.deepEqual(shown(), around('alpha day out'));
          assert.equal(text(), row('alpha'));
          for (let round = 0; round < 3; round += 1) {
            undo([line, 0]);
            assert.deepEqual(shown(), around(' day out'));
            undo([line, 0], [line, 5]);
            assert.deepEqual(shown(), around(`sunny${spaces}day out`));
            assert.equal(text(), row('sunny'));
            redo([line, 0]);
            redo([line, 5]);
            assert.deepEqual(shown(), around('alpha day out'));
            assert.equal(text(), row('alpha'));
          }
        });
      }

test('a first word deleted letter by letter keeps the space behind it', () => {
  open('sun **day** out');
  pick([0, 3]);
  for (const end of [3, 2, 1]) takeOut('deleteContentBackward', [0, end - 1], [0, end]);
  assert.deepEqual(shown(), [' day out']);
  press('insertText', 'alpha');
  assert.equal(text(), 'alpha **day** out');
});

test('all words of a line deleted leave no space behind', () => {
  for (const [md, end] of [
    ['sunny **day** out', 13],
    ['sunny ', 6]
  ] as const) {
    open(md);
    pick([0, 0], [0, end]);
    takeOut('deleteContentBackward', [0, 0], [0, end]);
    assert.equal(box().textContent, '');
    assert.equal(text(), '');
  }
});

test('a browser that keeps the space by itself has it left alone', () => {
  browser('Version/26.0 Safari');
  engine.splits = false;
  open('sunny **day** out');
  pick([0, 0], [0, 5]);
  takeOut('deleteContentBackward', [0, 0], [0, 5]);
  assert.equal(html(), '<p> <strong>day</strong> out</p>');
});

for (const [what, md, from, end, held] of [
  ['one space', 'sunny **day** out', 0, 5, 'sunny\u00a0'],
  ['two spaces, the last of them', 'sunny  **day** out', 0, 5, 'sunny \u00a0'],
  ['three spaces, the last of them', 'sunny   **day** out', 0, 5, 'sunny  \u00a0'],
  ['a part of two spaces picked too', 'sunny  **day** out', 0, 6, 'sunny \u00a0'],
  ['the space picked too', 'sunny **day** out', 0, 6, null],
  ['words behind other words', 'a sunny **day** out', 2, 7, null],
  ['nothing picked', 'sunny **day** out', 5, 5, null],
  ['plain words behind', 'sunny day out', 0, 5, null],
  ['nothing behind the space', 'sunny ', 0, 5, null]
] as const)
  test(`a deletion ${held ? 'holds' : 'leaves alone'}: ${what}`, () => {
    open(md);
    pick([0, from], [0, end]);
    const firm = new Set<Text>();
    assert.equal(holdLast(box() as unknown as HTMLElement, getSelection()!.getRangeAt(0), firm), held !== null);
    assert.deepEqual(
      [...firm].map((one) => one.data),
      held ? [held] : []
    );
  });
