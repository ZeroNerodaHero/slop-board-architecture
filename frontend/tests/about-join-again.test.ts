import assert from 'node:assert/strict';
import { test } from 'node:test';

import { beyond, box, compose, composeHere, engine, happen, html, open, pageOf, paste, pick, picked, press, redo, rewrite, show, type Spot, takeOut, text, told, undo } from './fake-editor.ts';

const { MD_MAX } = await import('../src/infra/about-blocks.ts');
const { dropsSpace, keepSplit } = await import('../src/infra/about-lines.ts');
const { overSpaces } = await import('../src/shared-components/about/text-room.ts');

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

function enter(md: string, line = 0, at = 7, key = 'insertParagraph') {
  open(md);
  pick([line, at]);
  press(key);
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

for (const back of [true, false])
  test(`the space follows its line over an empty line taken away with ${back ? 'backspace' : 'delete'}`, () => {
    enter(LOVE);
    turn(1, 'ksummer days', 1);
    turn(1, 'summer days', 0, 'deleteContentBackward');
    pick([0, 7]);
    press('insertParagraph');
    pick([back ? 2 : 1, 0]);
    assert.equal(press(back ? 'deleteContentBackward' : 'deleteContentForward'), false);
    join(back);
    assert.equal(text(), LOVE);
  });

test('a join puts no second space beside one that is there', () => {
  enter(LOVE);
  turn(1, 'nsummer days', 1);
  turn(1, 'n summer days', 2);
  join();
  assert.equal(html(), '<p>we <strong>love</strong>n summer days</p>');
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  turn(1, 'summer days', 0, 'deleteContentBackward');
  box().children[0]!.innerHTML = 'we <strong>love&nbsp;</strong>';
  pick([0, 8]);
  happen('input', { inputType: 'insertText', data: ' ' });
  pick([1, 0]);
  press('deleteContentBackward');
  assert.equal(html(), '<p>we <strong>love&nbsp;</strong>summer days</p>');
});

test('a new text with the same two lines knows nothing of a space from the text before', () => {
  enter(LOVE);
  show('tea');
  show('we **love**\n\nsummer days');
  pick([1, 11]);
  press('insertText', 'x');
  undo([1, 11]);
  pick([1, 0]);
  press('deleteContentBackward');
  assert.equal(text(), 'we **love**summer days');
});

test('a line put between the two takes no space', () => {
  enter(LOVE);
  turn(1, 'summer days', 0);
  box().children[1]!.before(pageOf('<p>foo</p>').children[0]!);
  pick([2, 0]);
  press('deleteContentBackward');
  assert.equal(text(), 'we **love**\n\nfoosummer days');
});

const over = (inputType: string, from: Spot, to: Spot, data: string | null = null) => {
  pick(from, to);
  return press(inputType, data);
};

for (const [md, typed] of [
  [LOVE, 'we **lovex** summer days'],
  [`we [love]${A} summer days`, `we [love]${A}x summer days`],
  ['we **love** *summer* days', 'we **lovex** *summer* days'],
  ['- we {lg|love} summer days\n- tea', '- we {lg|lovex} summer days\n- tea']
] as const)
  for (const left of [0, 1])
    for (const [inputType, data] of [
      ['deleteContentBackward', null],
      ['deleteContentForward', null],
      ['deleteWordBackward', null],
      ['deleteByCut', null],
      ['insertText', 'x']
    ] as const)
      test(`${inputType} over the break${left ? ' and a letter' : ''} after enter keeps the space in ${JSON.stringify(md)}`, () => {
        enter(md);
        if (left) turn(1, `k${md.includes('*summer') ? 'summer' : 'summer days'}${md.includes('*summer') ? ' days' : ''}`, 1);
        assert.equal(over(inputType, [0, 7], [1, left], data), false);
        assert.equal(text(), data ? typed : md);
      });

const COLOURS = ['red', 'green', 'blue', 'days'];

const lineWith = (word: string) => {
  const rows = box()
    .querySelectorAll('p,li,h2,blockquote')
    .map((line) => line.textContent);
  const line = rows.findIndex((row) => row.includes(word));
  return { line, at: rows[line]!.indexOf(word), end: rows[line - 1]?.length ?? 0 };
};

const TAKES = {
  'a pick and backspace': (line, end) => over('deleteContentBackward', [line - 1, end], [line, 0]),
  'a pick and delete': (line, end) => over('deleteContentForward', [line - 1, end], [line, 0]),
  'a pick and a letter': (line, end) => over('insertText', [line - 1, end], [line, 0], 'x'),
  'option and backspace': (line, end) => over('deleteWordBackward', [line - 1, end], [line, 0]),
  'cmd and backspace': (line) => over('deleteSoftLineBackward', [line, 0], [line, 0]),
  backspace: (line) => over('deleteContentBackward', [line, 0], [line, 0]),
  'delete from the line above': (line, end) => over('deleteContentForward', [line - 1, end], [line - 1, end])
} as const satisfies Record<string, (line: number, end: number) => boolean>;

const breakBehind = (...words: string[]) => {
  for (const word of words) {
    const { line, at } = lineWith(word);
    pick([line, at + word.length]);
    press('insertParagraph');
  }
};

const joinBefore = (word: string, how: keyof typeof TAKES) => {
  const { line, end } = lineWith(word);
  assert.equal(TAKES[how](line, end), false, `${how} before ${word}`);
};

for (const [md, typed] of [
  ['**red** **green** **blue** days', (x: string[]) => `**red${x[0]}** **green${x[1]}** **blue${x[2]}** days`],
  ['*red* ~~green~~ {lg|blue} days', (x: string[]) => `*red${x[0]}* ~~green${x[1]}~~ {lg|blue${x[2]}} days`],
  [`- [red]${A} **green** *blue* days\n- tea`, (x: string[]) => `- [red]${A}${x[0]} **green${x[1]}** *blue${x[2]}* days\n- tea`]
] as const)
  for (const how of Object.keys(TAKES) as (keyof typeof TAKES)[])
    for (const made of [
      ['red', 'green', 'blue'],
      ['blue', 'green', 'red'],
      ['green', 'red', 'blue']
    ])
      for (const taken of [
        ['green', 'blue'],
        ['blue', 'green'],
        ['green', 'blue', 'days'],
        ['days', 'blue', 'green'],
        ['blue', 'green', 'days'],
        ['blue', 'days', 'green']
      ])
        test(`breaks behind ${made.join(', ')} taken back before ${taken.join(', ')} with ${how} keep every space in ${JSON.stringify(md)}`, () => {
          open(md);
          breakBehind(...made.filter((word) => taken.includes(COLOURS[COLOURS.indexOf(word) + 1]!)));
          for (const word of taken) joinBefore(word, how);
          assert.equal(text(), typed(COLOURS.slice(1).map((word) => (how === 'a pick and a letter' && taken.includes(word) ? 'x' : ''))));
        });

const RED_GREEN = '**red** **green** blue days';
const words = () => text().replace(/\*/g, '');

const nativeJoin = (word: string, letters = 0) => {
  const { line, at, end } = lineWith(word);
  pick([line - 1, end], [line, at + letters]);
  assert.equal(takeOut('deleteContentBackward', [line - 1, end], [line, at + letters]), true);
};

test('a second enter in front of the marked word keeps the space behind it', () => {
  open(LOVE);
  breakBehind('love');
  pick([0, 3]);
  press('insertParagraph');
  joinBefore('summer', 'a pick and backspace');
  assert.equal(text(), 'we\n\n**love** summer days');
});

test('a second enter inside the word below puts no space there', () => {
  open('**red** green blue');
  breakBehind('red', 'gre');
  joinBefore('gre', 'a pick and backspace');
  nativeJoin('en');
  assert.equal(text(), '**red** green blue');
});

test('two lines that had no space between them get none, the break below gives its own back', () => {
  open('**red**\n\n**green** blue days');
  breakBehind('green');
  nativeJoin('green');
  assert.equal(words(), 'redgreen\n\nblue days');
  joinBefore('blue', 'a pick and backspace');
  assert.equal(words(), 'redgreen blue days');
});

test('a space taken away with a letter behind it does not come back with the next break', () => {
  open(RED_GREEN);
  breakBehind('red', 'green');
  nativeJoin('green', 1);
  joinBefore('blue', 'a pick and backspace');
  assert.equal(words(), 'redreen blue days');
});

const typeAnd = () => {
  open('**red** green blue days');
  breakBehind('red');
  turn(1, 'andgreen blue days', 3);
  press('insertParagraph');
};

test('letters typed after enter and a second enter behind them keep the space in front of the next word, whichever break goes first', () => {
  for (const order of [
    ['and', 'green'],
    ['green', 'and']
  ]) {
    typeAnd();
    for (const word of order) joinBefore(word, 'backspace');
    assert.equal(words(), 'redand green blue days');
  }
});

test('a letter behind a line parted at the space takes no space with it', () => {
  typeAnd();
  pick([1, 3]);
  press('insertText', 's');
  joinBefore('ands', 'backspace');
  assert.equal(words(), 'redands\n\ngreen blue days');
});

test('both words above the break deleted and a letter typed there keep the space below', () => {
  open(RED_GREEN);
  breakBehind('red', 'green');
  pick([0, 0], [1, 6]);
  assert.equal(takeOut('deleteContentBackward', [0, 0], [1, 6]), true);
  press('insertText', 'x');
  joinBefore('blue', 'backspace');
  assert.equal(words(), 'x blue days');
});

test('a line typed between two others takes no space, also when it ends like the one above', () => {
  open(LOVE);
  breakBehind('love', 'love');
  turn(2, 'summer days', 0);
  pick([1, 0]);
  press('insertText', 'love');
  pick([2, 0]);
  assert.equal(press('deleteContentBackward'), false);
  assert.equal(words(), 'we love\n\nlovesummer days');
});

for (const [what, steps] of [
  ['the upper one, an undo, the upper and the lower', ['green', undo, 'green', 'blue']],
  ['the upper one, an undo, the lower and the upper', ['green', undo, 'blue', 'green']],
  ['the lower one, an undo, the upper and the lower', ['blue', undo, 'green', 'blue']],
  ['both, two undos and both', ['green', 'blue', undo, undo, 'green', 'blue']],
  ['the upper one, an undo, a redo and the lower', ['green', undo, redo, 'blue']]
] as const)
  test(`two breaks behind marked words, taken back: ${what}, keep every space`, () => {
    open(RED_GREEN);
    breakBehind('red', 'green');
    for (const step of steps)
      if (typeof step === 'string') joinBefore(step, 'a pick and backspace');
      else step([0, 0]);
    assert.equal(text(), RED_GREEN);
  });

for (const [what, second, word] of [
  ['above', [0, 2], 'green'],
  ['below', [1, 6], 'green']
] as const)
  test(`a second enter ${what} the break and its undo keep the space`, () => {
    open(RED_GREEN);
    breakBehind('red');
    pick([...second]);
    press('insertParagraph');
    undo([...second]);
    joinBefore(word, 'a pick and backspace');
    assert.equal(text(), RED_GREEN);
  });

test('a pick that takes the place of the space leaves no space', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 2]), true);
});

test('a pick over the break leaves a letter in front of the space', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(text(), 'we **love**k summer days');
});

test('a pick over the break and the letters before it keeps the space', () => {
  enter(LOVE);
  assert.equal(over('deleteContentBackward', [0, 6], [1, 0]), false);
  assert.equal(text(), 'we **lov** summer days');
});

test('a pick over the break behind a typed space puts no second one', () => {
  enter(LOVE);
  turn(1, 'nsummer days', 1);
  turn(1, 'n summer days', 2);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), true);
});

test('plain words are left to the browser, which shows their space', () => {
  open('we love summer days');
  pick([0, 7]);
  press('insertParagraph');
  box().children[1]!.innerHTML = '&nbsp;summer days';
  pick([1, 0]);
  happen('input', { inputType: 'insertText', data: null });
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), true);
});

for (const [words, want] of [
  ['pp', 'we **lovepp** summer days'],
  ['a\nb', 'we **lovea b** summer days']
] as const)
  test(`${JSON.stringify(words)} pasted over the break after enter keeps the space`, () => {
    enter(LOVE);
    turn(1, 'ksummer days', 1);
    turn(1, 'summer days', 0, 'deleteContentBackward');
    pick([0, 7], [1, 0]);
    paste(words);
    assert.equal(text(), want);
  });

test('a typed space behind a picked letter stays where it was typed', () => {
  enter(LOVE);
  turn(1, 'asummer days', 1);
  turn(1, 'a summer days', 2);
  turn(1, 'a bsummer days', 3);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 1]), false);
  assert.equal(text(), 'we **love** b summer days');
});

test('a break behind a mark typed by hand keeps the space', () => {
  open(LOVE);
  rewrite((h) => h.replace('</strong>', '</strong>\u200b'));
  pick([0, 8]);
  press('insertParagraph');
  assert.equal(over('deleteContentBackward', [0, 8], [1, 0]), false);
  assert.equal(text(), LOVE);
});

test('words over the picked break in a full text leave room for the space', () => {
  open(`${'a'.repeat(MD_MAX - LOVE.length - 5)}\n\n${LOVE}`);
  pick([1, 7]);
  press('insertParagraph');
  turn(2, 'ksummer days', 1);
  turn(2, 'summer days', 0, 'deleteContentBackward');
  pick([1, 7], [2, 0]);
  paste('bcdefgh');
  assert.equal(text().length, MD_MAX);
  assert.deepEqual(told, ['words']);
  assert.ok(text().endsWith('we **lovebcd** summer days'), text().slice(-40));
});

test('enter over the picked break leaves no space to come back later', () => {
  open(`above\n\n${LOVE}`);
  pick([1, 7]);
  press('insertParagraph');
  over('insertParagraph', [1, 7], [2, 0]);
  over('deleteContentBackward', [1, 7], [2, 0]);
  assert.equal(text(), `above\n\n${LOVE}`);
  const native = over('deleteContentBackward', [0, 5], [1, 8]);
  assert.equal(text(), native ? `above\n\n${LOVE}` : 'abovesummer days');
});

test('a word composed over the break after enter keeps the space', () => {
  enter(LOVE);
  pick([0, 7], [1, 0]);
  compose('日本', '<p>we <strong>love日本</strong>summer days</p>', [0, 9]);
  assert.equal(text(), 'we **love日本** summer days');
});

test('undo of a break taken back by a pick puts the caret behind it, redo keeps the space', () => {
  enter(LOVE);
  const split = html();
  over('deleteContentBackward', [0, 7], [1, 0]);
  undo([0, 0]);
  assert.equal(html(), split);
  assert.deepEqual(picked(), caretAt(1));
  redo([0, 0]);
  assert.equal(text(), LOVE);
  assert.deepEqual(picked(), [
    [0, 7],
    [0, 7]
  ]);
});

for (const [what, letters] of [
  ['enter', 0],
  ['enter and a letter', 1]
] as const)
  test(`a break after ${what} picked and taken back again after an undo keeps the space`, () => {
    enter(LOVE);
    if (letters) turn(1, 'ksummer days', 1);
    for (let round = 1; round <= 3; round += 1) {
      assert.equal(over('deleteContentBackward', [0, 7], [1, letters]), false, `round ${round}`);
      assert.equal(text(), LOVE, `round ${round}`);
      undo([0, 0]);
    }
  });

for (const [what, plain] of [
  ['other words', 'we like\n\nwinter nights'],
  ['the same words', 'we love\n\nsummer days']
] as const)
  test(`plain lines with ${what} stay with the browser after the undo of a break behind a mark`, () => {
    open(`${LOVE}\n\n${plain}`);
    pick([0, 7]);
    press('insertParagraph');
    assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
    undo([0, 0]);
    assert.equal(over('deleteContentBackward', [2, 7], [3, 0]), true);
    assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
    assert.equal(text(), `${LOVE}\n\n${plain}`);
  });

for (const [what, steps] of [
  [
    'an undo, a redo and an undo',
    () => {
      undo([0, 0]);
      redo([0, 0]);
      undo([0, 0]);
    }
  ],
  [
    'a letter and two undos',
    () => {
      pick([0, 19]);
      press('insertText', 'x');
      assert.equal(text(), `${LOVE}x`);
      undo([0, 0]);
      undo([0, 0]);
    }
  ]
] as const)
  test(`a break taken back by a pick, then ${what}, keeps the space when it is taken back again`, () => {
    enter(LOVE);
    const split = html();
    assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
    steps();
    assert.equal(html(), split);
    assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
    assert.equal(text(), LOVE);
  });

test('a break made and taken back twice keeps the space when it is taken back again after an undo', () => {
  open(LOVE);
  for (let round = 1; round <= 2; round += 1) {
    pick([0, 7]);
    press('insertParagraph');
    assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false, `round ${round}`);
  }
  for (let round = 1; round <= 2; round += 1) {
    undo([0, 0]);
    assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false, `undo ${round}`);
    assert.equal(text(), LOVE, `undo ${round}`);
  }
});

test('two spaces in different places of the same words move to no line after an undo', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 1]), false);
  pick([0, 7]);
  press('insertParagraph');
  turn(1, 'ksummer days', 5);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(text(), 'we **love** ksummer days');
  undo([0, 0]);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), true);
});

test('a letter after the undo and the redo of a break taken back keeps one space', () => {
  enter(LOVE);
  over('deleteContentBackward', [0, 7], [1, 0]);
  undo([0, 0]);
  redo([0, 7]);
  press('insertText', 'x');
  assert.equal(text(), 'we **lovex** summer days');
});

test('two enters, a letter and two picks keep the space', () => {
  enter(LOVE);
  pick([1, 0]);
  press('insertParagraph');
  turn(2, 'ksummer days', 1);
  pick([1, 0], [2, 1]);
  assert.equal(takeOut('deleteContentBackward', [1, 0], [2, 1]), true);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(text(), LOVE);
});

const emptyLineAbove = (line: number) => {
  pick([line, 0]);
  happen('beforeinput', { inputType: 'insertParagraph', data: null, getTargetRanges: () => [getSelection()!.getRangeAt(0)] });
  box().children[line]!.before(pageOf('<p><br></p>').children[0]!);
  pick([line + 1, 0]);
  happen('input', { inputType: 'insertParagraph', data: null });
};

const madeTwice = () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  emptyLineAbove(1);
  turn(2, 'summer days', 0, 'deleteContentBackward');
  pick([1, 0], [2, 0]);
};

for (const [what, act, joined] of [
  ['taken back', () => takeOut('deleteContentBackward', [1, 0], [2, 0]), LOVE],
  ['typed over', () => press('insertText', 'x'), 'we **love**x summer days'],
  ['pasted over', () => paste('pp'), 'we **love**pp summer days'],
  ['composed over', () => compose('日本', '<p>we <strong>love</strong></p><p>日本summer days</p>', [1, 2]), 'we **love**日本 summer days']
] as const)
  test(`the space goes along when the second of two breaks is ${what}, then the first is taken back`, () => {
    madeTwice();
    act();
    pick([1, 0]);
    assert.equal(press('deleteContentBackward'), false);
    assert.equal(text(), joined);
  });

test('a letter typed over the empty line and the place of the space leaves no space', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  pick([1, 0]);
  press('insertParagraph');
  over('insertText', [1, 0], [2, 2], 'x');
  join();
  assert.equal(text(), 'we **love**xummer days');
});

test('the space given back in front of a link stands outside the link', () => {
  enter(`we **love** [summer]${A} days`);
  turn(1, 'ksummer days', 1);
  turn(1, 'summer days', 0, 'deleteContentBackward');
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(html(), '<p>we <strong>love</strong> <a href="https://x.example/a">summer</a> days</p>');
});

for (const [what, change, joined] of [
  ['gets two more letters', () => (pick([0, 7]), press('insertText', 'ly')), 'we **lovely** summer days'],
  ['is drawn anew', () => box().children[0]!.replaceWith(box().children[0]!.cloneNode(true)), LOVE]
] as const)
  test(`a pick over the break keeps the space when the line above ${what}`, () => {
    enter(LOVE);
    turn(1, 'ksummer days', 1);
    turn(1, 'summer days', 0, 'deleteContentBackward');
    change();
    assert.equal(over('deleteContentBackward', [0, joined.length - 16], [1, 0]), false);
    assert.equal(text(), joined);
  });

test('a line that got other words from somewhere else takes no space', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  box().children[1]!.innerHTML = 'winter nights';
  over('deleteContentBackward', [0, 7], [1, 0]);
  assert.match(html(), /winter nights<\/p>$/);
});

test('a line that got more words from somewhere else takes no space between them when the break above it goes', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  emptyLineAbove(1);
  box().children[2]!.innerHTML = 'warm ksummer days';
  pick([1, 0], [2, 0]);
  takeOut('deleteContentBackward', [1, 0], [2, 0]);
  pick([1, 0]);
  press('deleteContentBackward');
  assert.match(text(), /warm ksummer days$/);
});

test('other words than the picked ones left by the browser take no space between them', () => {
  madeTwice();
  happen('beforeinput', { inputType: 'insertText', data: 'x', getTargetRanges: () => [getSelection()!.getRangeAt(0)] });
  box().children[2]!.remove();
  box().children[1]!.innerHTML = 'long winter nights';
  pick([1, 18]);
  happen('input', { inputType: 'insertText', data: 'x' });
  pick([1, 0]);
  press('deleteContentBackward');
  assert.match(text(), /long winter nights$/);
});

test('a space the browser drops at enter in a heading comes back with a pick over the break', () => {
  open('# we love **summer** days');
  const was = html();
  pick([0, 7]);
  happen('beforeinput', { inputType: 'insertParagraph', data: null, getTargetRanges: () => [] });
  box().innerHTML = was.replace('we love ', 'we love</strong></p><p><strong data-head="1">');
  pick([1, 0]);
  happen('input', { inputType: 'insertParagraph', data: null });
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(text(), '# we love **summer** days');
});

test('undo of a pick over the break and a letter picks both again', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  over('deleteContentBackward', [0, 7], [1, 1]);
  undo([0, 0]);
  assert.deepEqual(picked(), [
    [0, 7],
    [1, 1]
  ]);
});

test('undo of an enter over the picked break picks the break again', () => {
  enter(LOVE);
  over('insertParagraph', [0, 7], [1, 0]);
  undo([0, 0]);
  assert.deepEqual(picked(), [
    [0, 7],
    [1, 0]
  ]);
});

test('a break brought back by a redo keeps the space when it is taken back by a pick', () => {
  enter(LOVE);
  undo([0, 7]);
  assert.equal(text(), LOVE);
  redo([1, 0]);
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(text(), LOVE);
});

test('words pasted over the break after enter leave a heading a heading', () => {
  enter('# we **love** summer days');
  pick([0, 7], [1, 0]);
  paste('pp');
  assert.equal(text(), '# we **lovepp** summer days');
});

for (const [what, left, words, want, caret] of [
  ['that end in a break bring no space of their own', 0, 'a\n', 'we lovea\nsummer', 9],
  ['in front of a letter left there bring no space', 1, 'a\nb', 'we lovea\nbk', 10],
  ['keep the caret in front of the space', 0, 'a\nb', 'we lovea\nb summer', 10]
] as const)
  test(`lines pasted over the break after enter ${what}`, () => {
    enter(LOVE);
    turn(1, 'ksummer days', 1);
    if (!left) turn(1, 'summer days', 0, 'deleteContentBackward');
    pick([0, 7], [1, 0]);
    paste(words);
    assert.ok(box().textContent.startsWith(want), box().textContent);
    assert.deepEqual(picked(), [
      [0, caret],
      [0, caret]
    ]);
  });

test('an undo gives the space of a gone line to no line under other words', () => {
  open(`${LOVE}\n\ntea\n\nsummer days`);
  pick([0, 7]);
  press('insertParagraph');
  over('deleteContentBackward', [0, 7], [1, 0]);
  pick([0, 19]);
  press('insertText', 'x');
  undo([0, 19]);
  assert.equal(over('deleteContentBackward', [1, 3], [2, 0]), true);
});

test('a line still in the box keeps its own space at an undo', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  over('deleteContentBackward', [0, 7], [1, 0]);
  assert.equal(text(), 'we **love**k summer days');
  takeOut('deleteContentBackward', [0, 8], [0, 9]);
  pick([0, 7]);
  press('insertText', ' ');
  pick([0, 7]);
  press('insertParagraph');
  happen('input', { inputType: 'historyUndo', data: null });
  assert.equal(over('deleteContentBackward', [0, 7], [1, 0]), false);
  assert.equal(text(), 'we **love** ksummer days');
});

const front = () => {
  const all = box().querySelectorAll('p,li')[1]!.all.filter((node) => node.nodeName === '#text' && node.textContent);
  window.getSelection()?.collapse(all[0] as unknown as Node, 0);
};

const swap = (letters: number, words = '') => {
  assert.equal(takeOut('deleteContentForward', [1, 0], [1, letters + 1]), true);
  front();
  for (const letter of words) press('insertText', letter);
};

const LASTS = [
  ['backspace', 'deleteContentBackward', [1, 0]],
  ['delete from the line above', 'deleteContentForward', [0, 7]],
  ['cmd and backspace', 'deleteHardLineBackward', [1, 0]],
  ['the break picked and backspace', 'deleteContentBackward', [0, 7], [1, 0]],
  ['the break picked and cut', 'deleteByCut', [0, 7], [1, 0]],
  ['option and backspace', 'deleteWordBackward', [0, 7], [1, 0]],
  ['a letter over the picked break', 'insertText', [0, 7], [1, 0]]
] as [string, string, Spot, Spot?][];

for (const [what, change, word] of [
  ['its first letter deleted and typed anew', () => swap(1, 'S'), 'Summer'],
  ['its first two letters deleted and typed anew', () => swap(2, 'SU'), 'SUmmer'],
  ['its first letter deleted', () => swap(1), 'ummer'],
  [
    'its first letter deleted twice and typed anew',
    () => {
      swap(1, 'x');
      pick([1, 1]);
      takeOut('deleteContentBackward', [1, 0], [1, 1]);
      front();
      press('insertText', 'S');
    },
    'Summer'
  ],
  [
    'its first letter deleted and undone',
    () => {
      swap(1);
      undo([1, 0], [1, 2]);
    },
    'summer'
  ],
  [
    'its first letter deleted, undone, redone and typed anew',
    () => {
      swap(1);
      undo([1, 0], [1, 2]);
      redo([1, 0]);
      front();
      press('insertText', 'S');
    },
    'Summer'
  ],
  ['a letter typed over its picked first one', () => turn(1, 'Summer days', 1), 'Summer'],
  [
    'letters pasted for its deleted first one',
    () => {
      swap(1);
      paste('Su');
    },
    'Suummer'
  ],
  [
    'a word composed for its deleted first letter',
    () => {
      swap(1);
      composeHere('に', '日', '日本');
    },
    '日本ummer'
  ]
] as [string, () => void, string][])
  for (const [last, inputType, from, to] of LASTS)
    test(`${last} after enter and ${what} puts the space in front of the word`, () => {
      enter(LOVE);
      change();
      const typed = inputType === 'insertText' ? 'x' : null;
      const own = inputType.includes('Line') ? (pick([1, 0]), press(inputType, null, [[1, 0], [1, 0]])) : over(inputType, from, to ?? from, typed);
      assert.equal(own, false);
      assert.equal(text(), `we **love${typed ?? ''}** ${word} days`);
    });

test('a letter typed in front of a word whose first letter was typed anew stays before the space', () => {
  enter(LOVE);
  swap(1, 'S');
  front();
  press('insertText', 'k');
  join();
  assert.equal(text(), 'we **love**k Summer days');
});

test('the first letter typed anew behind a letter left there keeps the space between the two', () => {
  enter(LOVE);
  turn(1, 'ksummer days', 1);
  pick([1, 1]);
  assert.equal(takeOut('deleteContentForward', [1, 1], [1, 2]), true);
  pick([1, 1]);
  press('insertText', 'S');
  join();
  assert.equal(text(), 'we **love**k Summer days');
});

for (const back of [true, false])
  test(`two lines with the words of a break taken back get no space from it after an undo, with ${back ? 'backspace' : 'a pick'}`, () => {
    open('we **love** summer\n\nwe love\n\nsummer');
    pick([0, 7]);
    press('insertParagraph');
    join();
    press('insertText', 'k');
    undo([0, 7]);
    if (back) {
      pick([2, 0]);
      assert.equal(press('deleteContentBackward'), false);
      assert.equal(text(), 'we **love** summer\n\nwe lovesummer');
    } else assert.equal(over('deleteContentBackward', [1, 7], [2, 0]), true);
  });

for (const typed of ['S', 'SU'])
  test(`${typed} typed over an empty line above a word with its first letter deleted keeps the word whole`, () => {
    enter(LOVE);
    pick([1, 0]);
    press('insertParagraph');
    turn(2, 'ummer days', 0, 'deleteContentForward');
    pick([1, 0], [2, 0]);
    for (const letter of typed) press('insertText', letter);
    join();
    assert.equal(text(), `we **love** ${typed}ummer days`);
  });

test('two lines of the opened text get no space after undos back past an enter in their words', () => {
  open('we **love**\n\nsummer days');
  join(false);
  pick([0, 7]);
  press('insertText', ' ');
  pick([0, 7]);
  press('insertParagraph');
  swap(1, 's');
  for (let i = 0; i < 5; i += 1) undo([0, 0]);
  assert.equal(text(), 'we **love**\n\nsummer days');
  join();
  assert.equal(text(), 'we **love**summer days');
});

test('a word deleted with its space and typed anew keeps the space in front of it', () => {
  enter(LOVE);
  assert.equal(takeOut('deleteContentForward', [1, 0], [1, 8]), true);
  front();
  for (const letter of 'winter ') press('insertText', letter);
  join();
  assert.equal(text(), 'we **love** winter days');
});

for (const md of [LOVE, 'we love summer days'])
  for (const [what, steps] of [
    ['a letter and its undo', () => (press('insertText', 'k'), undo([1, 0]))],
    [
      'an undo and a redo',
      () => {
        undo([0, 7]);
        redo([1, 0]);
      }
    ]
  ] as [string, () => void][])
    test(`a space the person deleted does not come back after enter, ${what} in ${JSON.stringify(md)}`, () => {
      enter(md);
      join();
      assert.equal(text(), md);
      const glued = md.replace(' summer', 'summer');
      assert.equal(takeOut('deleteContentForward', [0, 7], [0, 8]), true);
      assert.equal(text(), glued);
      pick([0, 7]);
      press('insertParagraph');
      steps();
      join();
      assert.equal(text(), glued);
    });

const NEARLY = 'a'.repeat(MD_MAX - LOVE.length - 15);
for (const how of ['paste', 'drop'])
  for (const [what, history] of [
    ['', () => undefined],
    [', undo', () => undo([2, 11])],
    [', undo and redo', () => (undo([2, 11]), redo([4, 3]))]
  ] as [string, () => void][])
    test(`words put in behind the new line by a ${how}${what} leave the remembered space to its line`, () => {
      enter(`${NEARLY}\n\n${LOVE}`, 1);
      pick([2, 0]);
      over('insertText', [2, 0], [2, 1], 'k');
      takeOut('deleteContentBackward', [2, 0], [2, 1]);
      pick([2, 11]);
      if (how === 'paste') paste(' and warm nights');
      else press('insertFromDrop', ' and warm nights');
      const put = text().split('summer days')[1]!;
      assert.match(put, /^ and warm/);
      history();
      const rest = what === ', undo' ? '' : put;
      assert.ok(text().endsWith(`\n\nsummer days${rest}`), text().slice(-40));
      assert.equal(over('deleteContentBackward', [1, 7], [2, 0]), false);
      assert.deepEqual(text().split('\n\n').slice(1), [`we **love** summer days${rest}`]);
    });

test('an undo that leaves the lines in the box forgets a space they did not have then', () => {
  open('we **love**\n\nsummer days');
  const input = (inputType: string, words: string) => {
    pick([1, 0]);
    happen('beforeinput', { inputType, data: null, getTargetRanges: () => [] });
    box().children[1]!.innerHTML = words;
    pick([1, 0]);
    happen('input', { inputType, data: null });
  };
  input('insertParagraph', ' summer days');
  input('historyUndo', 'summer days');
  join();
  assert.equal(text(), 'we **love**summer days');
});

test('a space the browser drops at enter is seen from the two rows', () => {
  const split = (first: string, second: string, whole: string) => ({ first, second, whole, after: 0 });
  assert.equal(dropsSpace(split('<strong>we love</strong>', '<strong><em>summer</em></strong>', '<strong>we love <em>summer</em></strong>')), true);
  assert.equal(dropsSpace(split('we love', ' summer', 'we love summer')), false);
  assert.equal(dropsSpace(split('we lo', 've', 'we love')), false);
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

const GAPS = [
  ['love **blue** green', 'lovex **blue** green'],
  ['love *blue* green', 'lovex *blue* green'],
  ['love ~~blue~~ green', 'lovex ~~blue~~ green'],
  ['love {lg|blue} green', 'lovex {lg|blue} green'],
  [`love [blue]${A} green`, `lovex [blue]${A} green`],
  ['love ***blue*** green', 'lovex ***blue*** green'],
  ['- love **blue** green\n- tea', '- lovex **blue** green\n- tea'],
  ['> love **blue** green', '> lovex **blue** green']
] as const;

const shownRows = () =>
  box()
    .querySelectorAll('p,li,h2,blockquote')
    .map((line) => line.textContent.replace(/\u00a0/g, ' '));

for (const [md, typed] of GAPS) {
  for (const key of ['insertParagraph', 'insertLineBreak'])
    test(`${key} behind a plain word puts one space in front of the marked one in ${JSON.stringify(md)}`, () => {
      enter(md, 0, 4, key);
      assert.equal(shownRows()[key === 'insertParagraph' ? 1 : 0], key === 'insertParagraph' ? ' blue green' : 'love blue green');
    });
  for (const how of Object.keys(TAKES) as (keyof typeof TAKES)[])
    test(`a break behind a plain word taken back with ${how} shows one space in ${JSON.stringify(md)}`, () => {
      enter(md, 0, 4);
      const { line, end } = lineWith('blue');
      const letter = how === 'a pick and a letter';
      if (TAKES[how](line, end) && !letter) assert.equal(takeOut('deleteContentBackward', [0, 4], [1, 0]), true);
      assert.equal(shownRows()[0], letter ? 'lovex blue green' : 'love blue green');
      assert.equal(text(), letter ? typed : md);
    });
}

test('letters picked in front of the space and enter leave one space', () => {
  open('love *blue* green');
  pick([0, 2], [0, 4]);
  press('insertParagraph');
  assert.deepEqual(shownRows(), ['lo', ' blue green']);
});

for (const [what, md, line] of [
  ['two spaces typed by hand stay two', 'love\u00a0 *blue* green', '  blue green'],
  ['no space comes where there was none', 'love*blue* green', 'blue green'],
  ['plain words keep their one space', 'love blue green', ' blue green']
] as const)
  test(`enter behind a plain word: ${what}`, () => {
    enter(md, 0, 4);
    assert.equal(shownRows()[1], line);
  });

test('a space at the end of a line stays the space it was', () => {
  open('love blue');
  box().children[0]!.innerHTML = 'love ';
  pick([0, 4]);
  press('insertParagraph');
  assert.equal(box().children[1]!.textContent, '\u00a0 ');
});

const { firmSpace, freeSpace, holdSpace, mendSpaces } = await import('../src/shared-components/about/text-room.ts');

const firmed = (...words: string[]) => {
  const root = pageOf('<p>love <em>blue</em> green <b>days</b></p>') as unknown as HTMLElement;
  const was = root.innerHTML;
  const firm = new Set<Text>();
  const texts = root.querySelector('p')!.childNodes;
  for (const word of words) {
    const node = [...texts].find((one) => one.textContent!.trim() === word) as Text;
    const endOffset = node.data.trimEnd().length;
    firmSpace(root, { startContainer: node, startOffset: endOffset, endContainer: node, endOffset }, firm);
  }
  return { root, was, firm };
};

test('the firm space of an enter is the old one again after its undo', () => {
  const { root, was, firm } = firmed('love');
  assert.equal(root.innerHTML, was.replace('love ', 'love&nbsp;'));
  mendSpaces(root, firm, () => root.innerHTML === was);
  assert.equal(root.innerHTML, was);
});

test('one undo of two enters gives both old spaces back', () => {
  const { root, was, firm } = firmed('green', 'love');
  assert.equal(firm.size, 2);
  mendSpaces(root, firm, () => root.innerHTML === was);
  assert.equal(root.innerHTML, was);
});

test('one undo of the last of two enters leaves the space of the first alone', () => {
  const { root, was, firm } = firmed('green', 'love');
  const first = was.replace('green ', 'green&nbsp;');
  mendSpaces(root, firm, () => root.innerHTML === first);
  assert.equal(root.innerHTML, first);
});

test('a redo makes the space at the start of the line firm again', () => {
  const { root, firm } = firmed('love');
  const [text] = firm;
  text!.data = ' ';
  text!.parentNode!.insertBefore(document.createElement('br'), text!);
  const split = root.innerHTML.replace('<br> ', '<br>&nbsp;');
  mendSpaces(root, firm, () => root.innerHTML === split);
  assert.equal(root.innerHTML, split);
});

test('a text the box never had keeps its spaces as they are', () => {
  const { root, firm } = firmed('green', 'love');
  const now = root.innerHTML;
  mendSpaces(root, firm, () => false);
  assert.equal(root.innerHTML, now);
});

test('the caret behind the space stays behind it when an undo turns the space back', () => {
  const { root, was, firm } = firmed('love');
  const [text] = firm;
  for (const known of [() => root.innerHTML === was, () => false]) {
    text!.data = 'love\u00a0';
    getSelection()!.collapse(text!, 5);
    mendSpaces(root, firm, known);
    assert.deepEqual([getSelection()!.anchorNode === text, getSelection()!.anchorOffset], [true, 5]);
  }
});

const RED_BOLD = '**red** **green** blue';

const takeBack = (how: keyof typeof TAKES, line: number, end: number) => {
  if (TAKES[how](line, end)) assert.equal(takeOut('deleteContentBackward', [line - 1, end], [line, 0]), true);
};

const showing = (t: { after: (run: () => void) => void }) => {
  engine.shows = true;
  t.after(() => (engine.shows = false));
};

const typeBefore = (word: string, line: number, letters: string, caret = letters.length) => {
  const texts = box().querySelectorAll('p,li')[line]!.all.filter((node) => node.nodeName === '#text') as unknown as Text[];
  const first = texts.find((node) => node.data.includes(word))!;
  if (first.data.startsWith(' ')) first.data = first.data.trimStart();
  first.data = letters + first.data;
  getSelection()!.collapse(first, caret);
  happen('input', { inputType: 'insertText', data: letters });
};

for (const [md, want] of [
  [RED_BOLD, (x: string) => `**red${x} green** blue`],
  ['*red* *green* blue', (x: string) => `*red${x} green* blue`],
  ['- **red** **green** blue\n- tea', (x: string) => `- **red${x} green** blue\n- tea`],
  ['**red** green blue', (x: string) => `**red**${x} green blue`]
] as const)
  for (const how of ['backspace', 'cmd and backspace', 'delete from the line above', 'a pick and backspace', 'a pick and a letter'] as const)
    for (const enters of [1, 2, 3])
      for (const letters of ['x', 'and'])
        test(`${enters} enters, ${letters} typed there and ${how} leave the space behind the letters in ${JSON.stringify(md)}`, () => {
          enter(md, 0, 3);
          for (let more = 1; more < enters; more += 1) press('insertParagraph');
          typeBefore('green', enters, letters);
          for (let left = enters; left > 0; left -= 1) takeBack(left > 1 && how === 'a pick and a letter' ? 'backspace' : how, left, left === 1 ? 3 : 0);
          const over = how === 'a pick and a letter' ? 'x' : '';
          assert.equal(words(), want('').replace('red', `red${over}${letters}`).replace(/\*/g, ''));
          assert.deepEqual(shownRows()[0], `red${over}${letters} green blue`);
        });

const pickFrom = (from: number, to: number) => {
  const lines = box().children;
  getSelection()!.setBaseAndExtent(lines[from]!.firstChild as unknown as Node, 0, lines[to]!.all.find((node) => node.nodeName === '#text') as unknown as Node, 0);
};

test('a space typed behind the letters there is the only one between the words', () => {
  enter(RED_BOLD, 0, 3);
  typeBefore('green', 1, 'x ');
  joinBefore('x', 'backspace');
  assert.deepEqual(shownRows(), ['redx green blue']);
});

for (const [what, steps, rows] of [
  ['deleted', () => takeOut('deleteContentForward', [1, 0], [1, 1]), ['onetwo three']],
  ['typed over', () => over('insertText', [1, 0], [1, 1], 'k'), ['onektwo three']],
  ['typed over together with letters', () => over('insertText', [1, 0], [1, 3], 'k'), ['oneko three']],
  [
    'typed over together with letters, and a second enter behind them',
    () => {
      over('insertText', [1, 0], [1, 3], 'kelp');
      pick([1, 1]);
      press('insertParagraph');
    },
    ['onek', 'elpo three']
  ]
] as const)
  for (const how of ['backspace', 'a pick and backspace'] as const)
    test(`a space in plain words ${what} stays gone after ${how}`, (t) => {
      showing(t);
      enter('one two three', 0, 3);
      steps();
      takeBack(how, 1, 3);
      assert.deepEqual(shownRows(), rows);
    });

test('a space deleted by hand and brought back by the undo is there after the join', (t) => {
  showing(t);
  enter('one two three', 0, 3);
  takeOut('deleteContentForward', [1, 0], [1, 1]);
  undo([1, 0]);
  takeBack('backspace', 1, 3);
  assert.deepEqual(shownRows(), ['one two three']);
});

test('enter over picked empty bold lines leaves an empty line that has a break', () => {
  open('one\n\n**two** three');
  pick([0, 3]);
  press('insertParagraph');
  press('insertParagraph');
  for (const line of [1, 2]) box().children[line]!.innerHTML = '<b><br></b>';
  pickFrom(1, 3);
  assert.equal(press('insertParagraph'), false);
  assert.ok(box().children.every((line) => line.textContent || line.querySelector('br')), html());
  const lines = box().children.length;
  pick([lines - 1, 0]);
  press('deleteContentBackward');
  assert.equal(box().children.length, lines - 1);
});

test('enter over picked empty bold lines of a quote puts no quote inside a quote', () => {
  open('> one\n\n> **two** three');
  pick([0, 3]);
  press('insertParagraph');
  press('insertParagraph');
  for (const line of [1, 2]) box().children[line]!.innerHTML = '<b><br></b>';
  pickFrom(1, 3);
  assert.equal(press('insertParagraph'), false);
  assert.equal(html(), '<blockquote>one</blockquote><blockquote><b><br></b></blockquote><blockquote><strong>two</strong> three</blockquote>');
});

for (const md of [RED_BOLD, '**red** green blue'])
  test(`letters put there with the caret inside them keep the space behind them in ${JSON.stringify(md)}`, () => {
    enter(md, 0, 3);
    typeBefore('green', 1, 'abc', 1);
    typeBefore('green', 1, '', 3);
    joinBefore('abc', 'backspace');
    assert.deepEqual(shownRows(), ['redabc green blue']);
  });

const firstWords = (line: number) =>
  (box().querySelectorAll('p,li')[line]!.all.filter((node) => node.nodeName === '#text') as unknown as Text[]).find((node) => /[^ ]/.test(node.data.replace(/\u00a0/g, ' ')))!;

const letterByLetter = (line: number, was: string, now: string) => {
  const step = (from: string, to: string, inputType: string) => {
    const first = firstWords(line);
    const rest = first.data.replace(/^[ \u00a0]+/, (space) => (from ? '' : space.at(-1)!)).slice(from.length);
    first.data = to ? to + rest.replace(/^\u00a0/, ' ') : rest.replace(/^ /, '\u00a0');
    getSelection()!.collapse(first, to.length);
    happen('input', { inputType, data: inputType === 'insertText' ? to.at(-1) : null });
  };
  for (let left = was.length; left > 0; left -= 1) step(was.slice(0, left), was.slice(0, left - 1), 'deleteContentBackward');
  for (let typed = 1; typed <= now.length; typed += 1) step(now.slice(0, typed - 1), now.slice(0, typed), 'insertText');
};

const BEFORE = ['**red**', '*red*', '~~red~~', '{lg|red}', `[red]${A}`];

const allBack = (how: keyof typeof TAKES, enters: number) => {
  for (let left = enters; left > 0; left -= 1) takeBack(left > 1 && how === 'a pick and a letter' ? 'backspace' : how, left, left === 1 ? 3 : 0);
  return how === 'a pick and a letter' ? 'x' : '';
};

for (const before of BEFORE)
  for (const md of [`${before} green blue`, `${before} **green** blue`, `- ${before} green blue\n- tea`])
    for (const how of Object.keys(TAKES) as (keyof typeof TAKES)[])
      for (const enters of [1, 2])
        test(`${enters} enters, a word begun with a space typed there and ${how} keep both spaces in ${JSON.stringify(md)}`, () => {
          enter(md, 0, 3);
          for (let more = 1; more < enters; more += 1) press('insertParagraph');
          typeBefore('green', enters, '\u00a0ridge');
          const over = allBack(how, enters);
          assert.equal(shownRows()[0], `red${over} ridge green blue`);
        });

for (const before of BEFORE)
  for (const how of Object.keys(TAKES) as (keyof typeof TAKES)[])
    for (const [what, steps, words] of [
      ['typed again', () => letterByLetter(1, 'green', 'winter'), ' winter blue'],
      ['typed again twice', () => (letterByLetter(1, 'green', 'win'), letterByLetter(1, 'win', 'winter')), ' winter blue'],
      ['left empty', () => letterByLetter(1, 'green', ''), ' blue'],
      ['typed again behind letters put there', () => (typeBefore('green', 1, 'ridge'), letterByLetter(1, 'ridgegreen', 'winter')), ' winter blue'],
      ['typed again with letters put in front of it', () => (letterByLetter(1, 'green', 'winter'), typeBefore('winter', 1, 'ridge')), 'ridge winter blue']
    ].filter(([what]) => what !== 'left empty' || how !== 'a pick and a letter') as [string, () => unknown, string][])
      test(`the first word deleted letter by letter and ${what} keeps the space at the break after ${how} behind ${before}`, () => {
        enter(`${before} green blue`, 0, 3);
        steps();
        const over = allBack(how, 1);
        assert.deepEqual(shownRows(), [`red${over}${words}`]);
      });

for (const how of ['backspace', 'a pick and backspace'] as const)
  test(`the first word deleted behind letters put there leaves one space after ${how}`, () => {
    enter('**red** green blue', 0, 3);
    typeBefore('green', 1, '\u00a0r');
    letterByLetter(1, 'rgreen', 'r');
    takeBack(how, 1, 3);
    assert.deepEqual(shownRows(), ['red r blue']);
  });

test('the first word deleted under two breaks and typed again after one is picked away keeps the space', () => {
  enter('**red** green blue', 0, 3);
  press('insertParagraph');
  letterByLetter(2, 'green', '');
  takeBack('a pick and backspace', 2, 0);
  letterByLetter(1, '', 'winter');
  takeBack('backspace', 1, 3);
  assert.deepEqual(shownRows(), ['red winter blue']);
});

test('enter behind a word begun with a space keeps the hidden space for the line below', () => {
  enter('**red** green blue', 0, 3);
  typeBefore('green', 1, '\u00a0grove');
  press('insertParagraph');
  typeBefore('green', 2, 'k');
  takeBack('backspace', 2, 6);
  takeBack('backspace', 1, 3);
  assert.deepEqual(shownRows(), ['red grovek green blue']);
});

test('an undo and a redo of the first word typed again keep the space at the break', () => {
  enter('**red** green blue', 0, 3);
  letterByLetter(1, 'green', '');
  over('insertText', [1, 0], [1, 1], 'w ');
  undo([1, 0]);
  redo([1, 1]);
  takeBack('backspace', 1, 3);
  assert.deepEqual(shownRows(), ['red w blue']);
});

test('a line typed in between gets no space from the letters below it', () => {
  enter(RED_BOLD, 0, 3);
  typeBefore('green', 1, 'x');
  pick([0, 3]);
  press('insertParagraph');
  press('insertText', 'f');
  joinBefore('xgreen', 'backspace');
  assert.deepEqual(shownRows(), ['red', 'fx green blue']);
});

for (const md of [RED_BOLD, '{lg|red} {lg|green} blue', '- {lg|red} {lg|green} blue'])
  for (const letters of ['', 'x'])
    test(`an empty line in between picked away keeps the space with ${letters || 'nothing'} typed in ${JSON.stringify(md)}`, () => {
      enter(md, 0, 3);
      if (letters) typeBefore('green', 1, letters);
      pick([0, 3]);
      press('insertParagraph');
      takeBack('a pick and backspace', 2, 0);
      takeBack('backspace', 1, 3);
      assert.deepEqual(shownRows(), [`red${letters} green blue`]);
    });

for (const [what, words, spot, held] of [
  ['behind a marked word', 'x\ny', [1, 4], 'love <em>blue</em>&nbsp;green <b>days</b>'],
  ['in front of a marked word', 'x\ny', [0, 4], 'love&nbsp;<em>blue</em> green <b>days</b>'],
  ['behind a marked word with a break last', 'x\n', [1, 4], null],
  ['in front of a marked word with a break last', 'x\n', [0, 4], 'love&nbsp;<em>blue</em> green <b>days</b>'],
  ['inside a word', 'x\ny', [0, 2], null],
  ['at the end of the line', 'x\ny', [3, 4], null]
] as const)
  test(`the space a paste ${what} would lose is held, let go and mended`, () => {
    const root = pageOf('<p>love <em>blue</em> green <b>days</b></p>') as unknown as HTMLElement;
    const was = root.innerHTML;
    const part = root.querySelector('p')!.childNodes[spot[0]]!;
    const node = part.firstChild ?? part;
    const firm = new Set<Text>();
    getSelection()!.collapse(node, spot[1]);
    const at = { startContainer: node, startOffset: spot[1], endContainer: node, endOffset: spot[1] };
    assert.equal(holdSpace(root, at, words, firm), held !== null);
    assert.equal(root.innerHTML, held === null ? was : `<p>${held}</p>`);
    if (held === null) return;
    freeSpace(root);
    assert.equal(root.innerHTML, was);
    holdSpace(root, at, words, firm);
    mendSpaces(root, firm, () => root.innerHTML === was);
    assert.equal(root.innerHTML, was);
    assert.deepEqual([getSelection()!.anchorNode === node, getSelection()!.anchorOffset], [true, spot[1]]);
  });

const NEXT_TO = [
  ['**', '**'],
  ['*', '*'],
  ['~~', '~~'],
  ['{lg|', '}'],
  ['[', `]${A}`],
  ['***', '***']
] as const;

function pasteLines(words: string) {
  engine.splits = true;
  try {
    paste(words);
  } finally {
    engine.splits = false;
  }
}

for (const [open_, close] of NEXT_TO) {
  const md = `we ${open_}love${close} summer`;
  for (const [what, from, to, words, rows] of [
    ['behind it', 7, 7, 'x\ny', ['we lovex', 'y summer']],
    ['behind it with a break first', 7, 7, '\nand', ['we love', 'and summer']],
    ['in front of its space', 2, 2, 'x\ny', ['wex', 'y love summer']],
    ['in front of it', 3, 3, 'x\ny', ['we x', 'ylove summer']],
    ['inside it', 5, 5, 'x\ny', ['we lox', 'yve summer']],
    ['over it', 3, 7, 'x\ny\nz', ['we x', 'y', 'z summer']],
    ['over its end', 5, 7, 'x\ny', ['we lox', 'y summer']],
    ['over the word in front', 0, 2, 'x\ny', ['x', 'y love summer']],
    ['over the space behind it', 7, 8, 'x\ny', ['we lovex', 'ysummer']]
  ] as const)
    test(`lines pasted ${what} keep every space once in ${JSON.stringify(md)}`, () => {
      open(md);
      pick([0, from], [0, to]);
      pasteLines(words);
      const last = rows.length - 1;
      const typed = words.length - words.lastIndexOf('\n') - 1;
      assert.deepEqual(shownRows(), rows);
      assert.deepEqual(picked(), [
        [last, typed],
        [last, typed]
      ]);
      assert.ok(!html().includes('&nbsp;'), html());
      assert.equal(text().replace(/[*~]|\{lg\||\}|\[|\]\([^)]*\)/g, ''), rows.join('\n\n'));
      undo([0, from], [0, to]);
      assert.deepEqual(shownRows(), ['we love summer']);
      assert.equal(text(), md);
      redo([last, typed]);
      assert.deepEqual(shownRows(), rows);
      pick([last, 0]);
      if (press('deleteContentBackward')) takeOut('deleteContentBackward', [last - 1, rows[last - 1]!.length], [last, 0]);
      assert.deepEqual(shownRows(), [...rows.slice(0, -2), rows.slice(-2).join('')]);
    });
}

for (const [open_, close] of NEXT_TO)
  for (const [where, over_, below] of [
    ['', '', ''],
    ['in a middle line ', 'first\n\n', '\n\nlast'],
    ['in a list ', '- first\n- ', '\n- last']
  ] as const)
    for (const [what, from, end, words, rows] of [
      ['the first word and a plain one', 0, 8, 'x\ny', ['x', 'y day out']],
      ['the first word and a plain one, three', 0, 8, 'x\ny\nz', ['x', 'y', 'z day out']],
      ['the first word and a part of a plain one', 0, 6, 'x\ny', ['x', 'yny day out']],
      ['the first word and a plain one and its space', 0, 9, 'x\ny', ['x', 'yday out']],
      ['the end of the first word and a plain one', 1, 8, 'x\ny', ['nx', 'y day out']],
      ['the first word', 0, 3, 'x\ny', ['x', 'y tiny day out']],
      ['the first word, a space in the first of them,', 0, 3, 'x y\nz', ['x y', 'z tiny day out']],
      ['the first word, a space in the first of three,', 0, 3, 'x y\nz\nx', ['x y', 'z', 'x tiny day out']],
      ['the first word, a tab in the first of them,', 0, 3, 'x\ty\nz', ['x\ty', 'z tiny day out']],
      ['the first word, an empty one first,', 0, 3, '\nx\ny', ['', 'x', 'y tiny day out']],
      ['the end of the first word, a space in the first of them,', 1, 3, 'x y\nz', ['nx y', 'z tiny day out']],
      ['the end of the first word, an empty one first,', 1, 3, '\nx\ny', ['n', 'x', 'y tiny day out']]
    ] as const) {
      const md = `${over_}${open_}new${close} tiny day out${below}`;
      test(`lines pasted ${where}over ${what} keep the space behind them in ${JSON.stringify(md)}`, () => {
        open(md);
        const line = over_ ? 1 : 0;
        const around = (...middle: string[]) => (over_ ? ['first', ...middle, 'last'] : middle);
        pick([line, from], [line, end]);
        pasteLines(words);
        const last = line + rows.length - 1;
        const typed = words.length - words.lastIndexOf('\n') - 1;
        assert.deepEqual(shownRows(), around(...rows));
        assert.deepEqual(picked(), [
          [last, typed],
          [last, typed]
        ]);
        assert.ok(!html().includes('&nbsp;'), html());
        undo([line, from], [line, end]);
        assert.deepEqual(shownRows(), around('new tiny day out'));
        assert.equal(text(), md);
        redo([last, typed]);
        assert.deepEqual(shownRows(), around(...rows));
      });
    }

const oneSpace = (words: string) => words.replace(/ +/g, ' ');
const oneSpaced = () => shownRows().map(oneSpace);

for (const [open_, close] of NEXT_TO)
  for (const gap of ['  ', '   '])
    for (const [where, over_, below] of [
      ['', '', ''],
      ['in a middle line ', 'first\n\n', '\n\nlast'],
      ['in a list ', '- first\n- ', '\n- last']
    ] as const)
      for (const [what, from, words, rows] of [
        ['a word', 0, 'x\ny', ['x', 'y tiny day']],
        ['a word, three', 0, 'x\ny z\nx', ['x', 'y z', 'x tiny day']],
        ['the end of a word', 1, 'x\ny', ['nx', 'y tiny day']]
      ] as const) {
        const md = `${over_}${open_}new${close}${gap}tiny day${below}`;
        test(`lines pasted ${where}over ${what} keep off the next word in ${JSON.stringify(md)}`, () => {
          open(md);
          const line = over_ ? 1 : 0;
          const around = (...middle: string[]) => (over_ ? ['first', ...middle, 'last'] : middle);
          const last = line + rows.length - 1;
          pick([line, from], [line, 3]);
          pasteLines(words);
          assert.deepEqual(oneSpaced(), around(...rows));
          assert.deepEqual(picked(), [
            [last, 1],
            [last, 1]
          ]);
          assert.ok(!html().includes('&nbsp;'), html());
          undo([line, from], [line, 3]);
          assert.deepEqual(shownRows(), around(`new${gap}tiny day`));
          assert.equal(text(), oneSpace(md));
          redo([last, 1]);
          assert.deepEqual(oneSpaced(), around(...rows));
        });
      }

test('lines that end in a space leave two spaces behind a marked word as they are', () => {
  open('{lg|new}  tiny day');
  pick([0, 0], [0, 3]);
  const runs: string[] = [];
  const run = document.execCommand;
  document.execCommand = (name: string, ui?: boolean, value?: string) => {
    runs.push(html());
    return run.call(document, name, ui, value);
  };
  try {
    pasteLines('x\ny ');
  } finally {
    document.execCommand = run;
  }
  assert.ok(!runs[0]!.includes('&nbsp;'), runs[0]);
});

for (const [open_, close] of [
  ['**[', `]${A}**`],
  ['[**', `**]${A}`],
  ['{lg|[', `]${A}}`]
])
  for (const [where, over_, below] of [
    ['', '', ''],
    ['in a middle line ', 'one\n\n', '\n\nsix'],
    ['in a list ', '- one\n- ', '\n- six']
  ] as const)
    test(`a letter and a line pasted ${where}over ${open_}new${close} keep off the next word in chrome`, () => {
      const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
      Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Chrome' }, configurable: true });
      try {
        open(`${over_}${open_}new${close} t${below}`);
        const line = over_ ? 1 : 0;
        pick([line, 0], [line, 3]);
        pasteLines('h\nb c');
        assert.match(text(), /b c t/);
        undo([line, 0], [line, 3]);
        assert.equal(text(), `${over_}${open_}new${close} t${below}`);
      } finally {
        Object.defineProperty(globalThis, 'navigator', was);
      }
    });

for (const [what, md, from, words, chromium, spaces] of [
  ['one letter first in chrome', `**[new]${A}** t`, 0, 'h\nb', true, ' '],
  ['one letter first in safari', `**[new]${A}** t`, 0, 'h\nb', false, undefined],
  ['two letters first', `**[new]${A}** t`, 0, 'hi\nb', true, undefined],
  ['a plain link', `[new]${A} t`, 0, 'h\nb', true, undefined],
  ['the end of the link', `**[new]${A}** t`, 1, 'h\nb', true, undefined]
] as const)
  test(`the space behind a marked link is ${spaces ? '' : 'not '}taken along by pasted lines: ${what}`, () => {
    open(md);
    pick([0, from], [0, 3]);
    assert.equal(overSpaces(box() as unknown as HTMLElement, getSelection()!.getRangeAt(0), words, chromium)?.spaces, spaces);
  });

for (const [what, words, spaces] of [
  ['two lines', 'x\ny', 1],
  ['an empty line between them', 'x\n\ny', 1],
  ['an empty first line', '\ny', 0],
  ['two empty lines first', '\n\ny', 0],
  ['a break at the end', 'x\ny\n', 0],
  ['one line', 'x', 0]
] as const)
  test(`the space behind a marked word and a plain one is ${spaces ? '' : 'not '}written again with ${what}`, () => {
    open('**new** tiny day out');
    pick([0, 0], [0, 8]);
    const put: string[] = [];
    const run = document.execCommand;
    document.execCommand = (name: string, ui?: boolean, value?: string) => {
      if (name === 'insertText') put.push(value ?? '');
      return run.call(document, name, ui, value);
    };
    try {
      pasteLines(words);
    } finally {
      document.execCommand = run;
    }
    assert.deepEqual(put, [words + ' '.repeat(spaces)]);
  });

for (const [what, from, end, words, spaces] of [
  ['the first of them with a space', 0, 3, 'x y\nz', ' '],
  ['the first of them with a tab', 0, 3, 'x\ty\nz', ' '],
  ['an empty one first', 0, 3, '\nx\ny', ' '],
  ['over the end of the word', 1, 3, 'x y\nz', ' '],
  ['no space in the first of them', 0, 3, 'x\ny z', undefined],
  ['a pick that ends inside the word', 0, 2, 'x y\nz', undefined],
  ['nothing picked', 3, 3, 'x y\nz', undefined]
] as const)
  test(`the space behind one marked word is ${spaces ? '' : 'not '}taken along by pasted lines: ${what}`, () => {
    open('**new** tiny day out');
    pick([0, from], [0, end]);
    assert.equal(overSpaces(box() as unknown as HTMLElement, getSelection()!.getRangeAt(0), words)?.spaces, spaces);
  });

test('lines pasted over a marked word and words of the next line keep the space behind them', () => {
  open('**new** tiny day\n\nlast words here');
  pick([0, 0], [1, 4]);
  pasteLines('x\ny');
  assert.deepEqual(shownRows(), ['x', 'y words here']);
  assert.ok(!html().includes('&nbsp;'), html());
});

test('lines pasted twice between two marked words keep the space behind them', () => {
  open('**red** *green* blue');
  pick([0, 3]);
  pasteLines('x\ny');
  pasteLines('x\ny');
  assert.deepEqual(shownRows(), ['redx', 'yx', 'y green blue']);
  assert.equal(text(), '**redx**\n\nyx\n\ny *green* blue');
});

test('lines that end in a break leave the next line as enter does', () => {
  open(LOVE);
  pick([0, 7]);
  pasteLines('x\n');
  assert.deepEqual(shownRows(), ['we lovex', ' summer days']);
  assert.ok(!html().includes('&nbsp;'), html());
  join();
  assert.equal(text(), 'we **lovex** summer days');
});

test('a letter typed behind lines that end in a break and taken away keeps the space for the join', () => {
  open(LOVE);
  pick([0, 7]);
  pasteLines('x\n');
  turn(1, 'qsummer days', 1);
  turn(1, 'summer days', 0);
  assert.equal(press('deleteContentBackward'), false);
  assert.equal(text(), 'we **lovex** summer days');
});

test('lines pasted at a line that enter made keep the space for the join', () => {
  open(LOVE);
  breakBehind('love');
  turn(1, 'qsummer days', 1);
  turn(1, 'summer days', 0);
  pasteLines('x\ny');
  for (const line of [2, 1]) {
    pick([line, 0]);
    assert.equal(press('deleteContentBackward'), false);
  }
  assert.equal(words(), 'we lovexy summer days');
});

const FULL = 'a'.repeat(MD_MAX - 300);
const MANY = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join('\n');
for (const [what, md, from, to] of [
  ['behind a bold word', 'one **two** three', 7, 7],
  ['over a pick that starts at a bold word', 'one **two** three', 4, 9],
  ['in front of a bold word', 'one **two** three', 4, 4],
  ['inside a bold word', 'one **two** three', 5, 5],
  ['behind a sized bold word', 'one {xl|**two**} three', 7, 7],
  ['at the end of a bold line', 'one **two three**', 13, 13],
  ['behind a link', `one [two]${A} three`, 7, 7],
  ['in front of a link', `one [two]${A} three`, 4, 4],
  ['inside a link', `one [two]${A} three`, 5, 5],
  ['inside a bold link', `one **[two]${A}** three`, 5, 5],
  ['in a list', '- one **two** three', 7, 7],
  ['over a plain word', 'one two three', 4, 7]
] as const)
  for (const tells of [false, true])
    test(`a paste of too many lines ${what} fills the box and no more${tells ? ' when the browser tells of it first' : ''}`, () => {
      open(`${FULL}\n\n${md}`);
      pick([1, from], [1, to]);
      engine.tells = tells;
      try {
        pasteLines(MANY);
      } finally {
        engine.tells = false;
      }
      assert.ok(text().length <= MD_MAX && text().length > MD_MAX - 8, `${text().length} letters`);
      assert.deepEqual(told, ['words']);
      assert.ok(text().endsWith(md.endsWith('**') ? '**' : 'hree'), text().slice(-40));
    });

test('a word too long for the box over a link is cut with the link still counted', () => {
  open(`${'a'.repeat(MD_MAX - 28)}\n\n[two]${A}`);
  assert.equal(text().length, MD_MAX);
  pick([1, 0], [1, 3]);
  paste(`${'b'.repeat(40)} more`);
  assert.equal(text().length, MD_MAX);
  assert.ok(text().endsWith(`[bbb]${A}`), text().slice(-40));
});

test('a heading further up keeps its count when lines are pasted into the next heading', () => {
  const heads = '## head **wolf** end';
  const md = (free: number) => `${heads}\n\n${'a'.repeat(MD_MAX - 44 - free)}\n\n## he **x** ad`;
  for (const free of [2, 3, 4, 5, 6, 8, 12]) {
    open(md(free));
    pick([1, 4], [2, 1]);
    pasteLines('x\ny\nz');
    assert.ok(text().length <= MD_MAX && text() !== md(free), `${free} free`);
    assert.ok(text().startsWith(heads));
  }
});
