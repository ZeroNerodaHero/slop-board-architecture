import assert from 'node:assert/strict';
import { test } from 'node:test';

import { beyond, box, engine, happen, html, open, pageOf, pick, picked, press, redo, rewrite, type Spot, takeOut, text, undo } from './fake-editor.ts';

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

const A = '(https://x.example/a)';
const LOVE = 'we **love** summer days';

function turn(line: number, words: string, caret: number, inputType = 'insertText') {
  const all = box()
    .querySelectorAll('p,li')
    [line]!.all.filter((node) => node.nodeName === '#text' && node.textContent) as unknown as Text[];
  const kept = all.slice(1).map((node) => node.data);
  if (all[0]!.data === ' ') {
    all[0]!.data = '';
    all[1]!.data = words.slice(0, words.length - kept.slice(1).join('').length);
  } else all[0]!.data = words.slice(0, words.length - kept.join('').length);
  pick([line, caret]);
  happen('input', { inputType, data: null });
}

function enter(md: string, line = 0, at = 7) {
  open(md);
  pick([line, at]);
  press('insertParagraph');
}

function join(back = true) {
  pick(back ? [1, 0] : [0, 7]);
  assert.equal(press(back ? 'deleteContentBackward' : 'deleteContentForward'), false);
}

for (const [md, stayed] of [
  [LOVE, 'we **love**k summer days'],
  [`we [love]${A} summer days`, `we [love]${A}k summer days`],
  ['we **love** **summer** days', null],
  ['- we {lg|love} summer days\n- tea', '- we {lg|love}k summer days\n- tea']
] as const)
  for (const back of [true, false])
    for (const left of stayed === null ? [false] : [true, false])
      test(`${back ? 'backspace' : 'delete'} after enter and a letter ${left ? 'left there' : 'taken back'} keeps the space in ${JSON.stringify(md)}`, () => {
        enter(md);
        turn(1, 'ksummer days', 1);
        if (!left) turn(1, 'summer days', 0, 'deleteContentBackward');
        join(back);
        assert.equal(text(), left ? stayed : md);
        assert.deepEqual(picked(), [
          [0, 7],
          [0, 7]
        ]);
      });

for (const [what, md, turns, joined] of [
  ['a word and a space typed there', LOVE, [['nsummer days', 1], ['n summer days', 2]], 'we **love**n summer days'],
  ['nothing typed there', LOVE, [], LOVE],
  ['letters like the rest put behind it', 'we **love** a', [['ka', 1], ['a', 0], ['aba', 3]], 'we **love** aba'],
  ['a letter taken back and a sign at the end', LOVE, [['ksummer days', 1], ['summer days', 0], ['summer days!', 12]], 'we **love** summer days!'],
  ['a letter left and a sign at the end', LOVE, [['ksummer days', 1], ['ksummer days!', 13]], 'we **love**k summer days!'],
  ['a letter and a pick over the place of the space', LOVE, [['ksummer days', 1], ['oummer days', 1]], 'we **love**oummer days']
] as const)
  test(`a join after enter and ${what}`, () => {
    enter(md);
    for (const [words, caret] of turns) turn(1, words, caret);
    join();
    assert.equal(text(), joined);
  });

test('two enters, a letter and three backspaces keep the space', () => {
  enter(LOVE);
  pick([1, 0]);
  press('insertParagraph');
  turn(2, 'ksummer days', 1);
  turn(2, 'summer days', 0, 'deleteContentBackward');
  for (const line of [2, 1]) {
    pick([line, 0]);
    assert.equal(press('deleteContentBackward'), false);
  }
  assert.equal(text(), LOVE);
});

test('a line put between the two takes no space', () => {
  enter(LOVE);
  turn(1, 'summer days', 0);
  box().children[1]!.before(pageOf('<p>foo</p>').children[0]!);
  pick([2, 0]);
  press('deleteContentBackward');
  assert.equal(text(), 'we **love**\n\nfoosummer days');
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

for (const [what, inputType, md, bare, caret, from, to, end] of [
  ['backspace', 'deleteContentBackward', 'one', '<p>one</p><br>', [-1, 1], [0, 3], [-1, 2], [-1, 1]],
  ['delete', 'deleteContentForward', 'two', '<br><p>two</p>', [-1, 0], [-1, 0], [0, 0], [0, 0]]
] as [string, string, string, string, Spot, Spot, Spot, Spot][]) {
  const openBare = () => {
    open(md);
    rewrite(() => bare);
  };

  test(`the undo of a ${what} at an emptied line with no line of its own puts the caret back`, () => {
    openBare();
    for (let round = 1; round <= 3; round += 1) {
      pick(caret);
      assert.equal(takeOut(inputType, from, to), true, `round ${round}`);
      assert.equal(html(), `<p>${md}</p>`, `round ${round}`);
      undo(from, end);
      assert.equal(html(), bare, `round ${round}`);
      assert.deepEqual(picked(), [caret, caret], `round ${round}`);
    }
  });

  test(`a break picked by hand beside an emptied line with no line of its own is picked again by the undo of a ${what}`, () => {
    openBare();
    pick(from, end);
    assert.equal(takeOut(inputType, from, to), true);
    undo(from, end);
    assert.deepEqual(picked(), [from, end]);
  });
}

test('the undo of a word and the break before an emptied line with no line of its own puts the caret back, a pick by hand stays picked', () => {
  open('one six');
  rewrite(() => '<p>one six</p><br>');
  for (const spot of [[-1, 1], [0, 4], [-1, 1]] as Spot[]) {
    pick(spot, [-1, 1]);
    assert.equal(takeOut('deleteWordBackward', [0, 4], [-1, 2]), true);
    undo([0, 4], [-1, 1]);
    assert.equal(html(), '<p>one six</p><br>');
    assert.deepEqual(picked(), [spot, [-1, 1]]);
  }
});

test('a word and a break picked by hand and typed over are picked again by the undo, also after a delete from the emptied line', () => {
  open('one six');
  rewrite(() => '<p>one six</p><br>');
  pick([-1, 1]);
  assert.equal(takeOut('deleteWordBackward', [0, 4], [-1, 2]), true);
  undo([0, 4], [-1, 1]);
  assert.deepEqual(picked(), [
    [-1, 1],
    [-1, 1]
  ]);
  pick([0, 4], [-1, 1]);
  assert.equal(press('insertText', 'q'), true);
  undo([0, 4], [-1, 1]);
  assert.deepEqual(picked(), [
    [0, 4],
    [-1, 1]
  ]);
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

for (const md of ['two six', 'one\n\ntwo six', '- one\n- **two six**'])
  for (const [what, past, left] of [
    ['a caret', [1, 1], [7, 7]],
    ['one end of a caret', [1, 0], [7, 7]],
    ['the end of a pick', [0, 1], [4, 7]],
    ['the end of a pick made backwards', [1, 0], [7, 4]]
  ] as const)
    test(`an undo and a redo that leave ${what} past the last letter put it behind that letter in ${JSON.stringify(md)}`, (t) => {
      open(md);
      const line = md.startsWith('two') ? 0 : 1;
      const want = left.map((letters) => [line, letters]) as [Spot, Spot];
      pick([line, 7]);
      press('insertText', 'q');
      t.after(() => (engine.past = [0, 0]));
      engine.past = [...past];
      undo(...want);
      assert.deepEqual(beyond(), [0, 0]);
      assert.deepEqual(picked(), want);
      redo(...want.map(([at, letters]) => [at, letters === 7 ? 8 : letters] as Spot));
      assert.deepEqual(beyond(), [0, 0]);
    });
