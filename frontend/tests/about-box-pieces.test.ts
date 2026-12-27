import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, compose, composeInTwo, engine, happen, html, joinSteps, open, pick, picked, press, redo, resize, rewrite, show, text, undo } from './fake-editor.ts';

const { mendMarks } = await import('../src/infra/about-mend.ts');
const { MD_MAX } = await import('../src/infra/about-blocks.ts');

const lg = (words: string) => `<span data-size="lg">${words}</span>`;
const lines = (...words: string[]) => words.map((line) => `<p>${line}</p>`).join('');
const link = (words: string) => lg(`<a href="https://x.example/a">${words}</a>`);
const LG = 3;
const linesOf = () => box().querySelectorAll('p').map((line) => line.textContent);
const put = (words: string, from: string, start = 0, end = start) => {
  open('we');
  box().innerHTML = words;
  const node = [...box().querySelectorAll('*')].find((el) => el.innerHTML === from)!;
  window.getSelection()!.setBaseAndExtent(node as unknown as Node, start, node as unknown as Node, end);
};

test('the open box draws a mark an old save broke over two lines whole again', () => {
  open('{lg|net\ntea}');
  assert.equal(html(), lines(`${lg('net')}<br>${lg('tea')}`));
});

test('a text already on the page is drawn again when its box opens', () => {
  open('');
  show('{lg|net\ntea}', false);
  assert.ok(html().includes('{lg|net'));
  show('{lg|net\ntea}', true);
  assert.equal(html(), lines(`${lg('net')}<br>${lg('tea')}`));
});

test('marks that are whole on one line stay as they are', () => {
  for (const md of ['~~*net~~\ntea*', '{lg|*net}\ntea*']) assert.equal(mendMarks(md), md);
});

test('a size for the whole text leaves the caret between its letters', () => {
  open('one two');
  pick([0, 3]);
  resize(LG);
  assert.equal(html(), lines(lg('one two')));
  assert.deepEqual(picked(), [
    [0, 3],
    [0, 3]
  ]);
});

test('an empty new line takes the size too, with the caret in it', () => {
  open('one');
  pick([0, 3]);
  press('insertParagraph');
  resize(LG);
  assert.equal(html(), lines(lg('one'), lg('<br>')));
  assert.equal(picked()[0]![0], 1);
});

test('a size that does not fit leaves the caret on its line', () => {
  const md = `${'a'.repeat(MD_MAX - 5)}\n\nb`;
  open(md);
  const was = html();
  pick([1, 0]);
  resize(LG);
  assert.equal(html(), was);
  assert.deepEqual(picked(), [
    [1, 0],
    [1, 0]
  ]);
});

test('spaces that are not drawn are left out when two lines become one', () => {
  open('one\n\ntwo');
  pick([1, 3]);
  press('insertText', ' ');
  pick([1, 0]);
  assert.equal(press('deleteContentBackward'), false);
  assert.equal(html(), lines('onetwo'));
});

test('a line split twice is whole again after two joins', () => {
  open('{lg|one two}');
  pick([0, 3]);
  press('insertParagraph');
  pick([1, 0]);
  press('insertParagraph');
  pick([2, 0]);
  press('deleteContentBackward');
  assert.equal(html(), lines(lg('one'), lg('two')));
  pick([1, 0]);
  press('deleteContentBackward');
  assert.equal(html(), lines(lg('one two')));
});

test('an empty second line is left to the browser', () => {
  open('one');
  pick([0, 3]);
  press('insertParagraph');
  pick([1, 0]);
  assert.equal(press('deleteContentBackward'), true);
  assert.equal(html(), lines('one', '<br>'));
});

test('redo of a join puts the caret where the lines met', () => {
  open('one\n\ntwo');
  pick([1, 0]);
  press('deleteContentBackward');
  undo([0, 0]);
  assert.equal(html(), lines('one', 'two'));
  redo([0, 0], [0, 6]);
  assert.equal(html(), lines('onetwo'));
  assert.deepEqual(picked(), [
    [0, 3],
    [0, 3]
  ]);
});

test('a break deleted beside a space leaves the space', () => {
  for (const [md, at, want] of [
    ['we\n**summer**', 2, 'we **summer**'],
    ['{lg|we\nsummer}', 2, '{lg|we} {lg|summer}'],
    ['**we**\nsummer', 2, '**we** summer']
  ] as const) {
    open(md);
    pick([0, at]);
    press('insertText', ' ');
    const line = window.getSelection()!;
    const spot = (box: Node) => [...box.childNodes].findIndex((kid) => kid.nodeName === 'BR');
    let box = line.anchorNode!;
    while (spot(box) < 0) box = box.parentNode!;
    line.setBaseAndExtent(box, spot(box), box, spot(box) + 1);
    assert.equal(press('deleteContentBackward'), false, html());
    assert.equal(text(), want);
  }
});

for (const chrome of [false, true])
  test(`a break made at the end of a link or a mark puts the caret before the space behind it in ${chrome ? 'chrome' : 'safari'}`, (t) => {
    engine.chrome = chrome;
    t.after(() => (engine.chrome = false));
    for (const [md, behind] of [
      ['we [summer](https://x.example/a) now', '\u00a0now'],
      ['{lg|we [summer](https://x.example/a) now}', '\u00a0now'],
      ['we **summer** now', '\u00a0now'],
      ['we **summer** **now**', '\u00a0'],
      ['we [summer](https://x.example/a) **now**', '\u00a0']
    ] as const) {
      open(md);
      pick([0, 'we summer'.length]);
      press('insertLineBreak');
      const at = window.getSelection()!;
      assert.equal(at.anchorNode?.nodeName, '#text', html());
      assert.equal(at.anchorNode?.textContent, behind);
      assert.equal(at.anchorOffset, 0);
    }
  });

test('redo of a break at the end of a link or a mark puts the caret before the space behind it', () => {
  for (const [md, behind] of [
    ['we [summer](https://x.example/a) now', '\u00a0now'],
    ['> we **summer** now', '\u00a0now'],
    ['{lg|we [summer](https://x.example/a) now}', '\u00a0now'],
    ['we **summer** **now**', '\u00a0']
  ] as const) {
    open(md);
    pick([0, 'we summer'.length]);
    press('insertLineBreak');
    const broken = text();
    for (let i = 0; i < 3; i++) {
      undo([0, 'we summer'.length]);
      assert.equal(text(), md);
      redo();
      const at = window.getSelection()!;
      assert.equal(at.anchorNode?.nodeName, '#text', html());
      assert.equal(at.anchorNode?.textContent, behind);
      assert.equal(at.anchorOffset, 0);
      assert.equal(text(), broken);
    }
  }
});

test('redo of a break that leaves the caret behind the words of the new line keeps it there', () => {
  open('we **summer** now');
  pick([0, 'we summer'.length]);
  press('insertLineBreak');
  undo([0, 'we summer'.length]);
  const end: [number, number] = [0, 'we summer now'.length];
  redo(end);
  assert.deepEqual(picked(), [end, end]);
});

test('undo right after a split leaves no picked break behind', () => {
  open('onetwo');
  pick([0, 3]);
  press('insertParagraph');
  press('insertText', 'Q');
  undo([0, 3], [1, 0]);
  assert.equal(html(), lines('one', 'two'));
  assert.deepEqual(picked(), [
    [1, 0],
    [1, 0]
  ]);
});

const composed = () => {
  open('{lg|one two}\n\n{lg|six ten}');
  pick([0, 5], [1, 4]);
  compose('Q', lines(`${lg('one tQ')}ten`), [0, 6]);
};

test('a word composed over a picked break keeps the size of both lines', () => {
  composed();
  assert.equal(html(), lines(lg('one tQten')));
  assert.equal(text(), '{lg|one tQten}');
});

test('one undo takes a composed word back with its pick', () => {
  composed();
  undo([0, 0]);
  assert.equal(html(), lines(lg('one two'), lg('six ten')));
  assert.deepEqual(picked(), [
    [0, 5],
    [1, 4]
  ]);
});

test('a word composed into an almost full text keeps all its letters', () => {
  const two = '{lg|[one two](https://x.example/a)}\n\nsix ten';
  const long = 'a'.repeat(MD_MAX - two.length - 10);
  open(`${long}\n\n${two}`);
  pick([1, 5], [2, 4]);
  const left = lines(long, `${link('one tQQQQQQQQQQQQ')}ten`);
  compose('QQQQQQQQQQQQ', left, [1, 17]);
  assert.ok(html() === left, html().slice(long.length));
});

test('a word composed from a line start into a list is left to the browser', () => {
  open('{lg|one}\n- {lg|six ten}');
  pick([0, 0], [1, 4]);
  const left = lines('Qten');
  compose('Q', left, [0, 1]);
  assert.equal(html(), left);
});

test('enter over a break and letters keeps the look of what is left of the line', () => {
  for (const [md, to, left] of [
    ['one two\n\n**six ten**', [1, 4], lines('one two', '<strong>ten</strong>')],
    ['one two\n\n*six ten*', [1, 4], lines('one two', '<em>ten</em>')],
    ['one two\n\nsea\n\n**six ten**', [2, 4], lines('one two', '<strong>ten</strong>')],
    ['one two\n**six ten**', [0, 11], lines('one two', '<strong>ten</strong>')],
    ['one two\n\n**six ten**', [1, 3], lines('one two', '<strong>&nbsp;ten</strong>')],
    ['one two\n\nsix *ten*', [1, 4], lines('one two', '<em>ten</em>')]
  ] as const) {
    open(md);
    const was = html();
    pick([0, 7], [...to]);
    const words = picked();
    assert.equal(press('insertParagraph'), false, md);
    assert.equal(html(), left, md);
    assert.deepEqual(picked(), [
      [1, 0],
      [1, 0]
    ]);
    undo([0, 0]);
    assert.equal(html(), was);
    assert.deepEqual(picked(), words);
    redo([0, 0]);
    assert.equal(html(), left);
  }
});

test('enter over a break and words with no look behind them is left to the browser', () => {
  for (const [md, to] of [
    ['one two\n\n**six ten**', [1, 7]],
    ['one two\n**six ten**', [0, 14]],
    ['one two\n\n**six** ten', [1, 3]]
  ] as const) {
    open(md);
    pick([0, 7], [...to]);
    assert.equal(press('insertParagraph'), true, md);
  }
});

const caretAt = (line: number) => [
  [line, 0],
  [line, 0]
];

test('enter over a picked break keeps the look of the second line', () => {
  for (const [md, left] of [
    ['one two\n\n**six ten**', lines('one two', '<strong>six ten</strong>')],
    ['**one two**\n\n*six* ten', lines('<strong>one two</strong>', '<em>six</em> ten')],
    ['one two\n\n> **six ten**\n> sun', `${lines('one two', '<strong>six ten</strong>')}<blockquote>sun</blockquote>`]
  ] as const) {
    open(md);
    pick([0, 7], [1, 0]);
    assert.equal(press('insertParagraph'), false, md);
    assert.equal(html(), left, md);
    assert.deepEqual(picked(), caretAt(1), md);
  }
});

test('enter over a picked break behind a list line or a quote leaves that line alone', () => {
  for (const [md, left] of [
    ['- one two\n\n**six ten**', '<ul><li>one two</li><li><strong>six ten</strong></li></ul>'],
    ['> one two\n\n**six ten**', '<blockquote>one two</blockquote><blockquote><strong>six ten</strong></blockquote>']
  ] as const) {
    open(md);
    const first = box().querySelector('li,blockquote');
    pick([0, 7], [1, 0]);
    assert.equal(press('insertParagraph'), false, md);
    assert.equal(html(), left, md);
    assert.equal(box().querySelector('li,blockquote'), first, md);
    assert.deepEqual(picked(), caretAt(1), md);
  }
});

test('enter is left to the browser when it loses no look', () => {
  for (const [md, from, to] of [
    ['one two\n\nsix **ten**', [0, 7], [1, 0]],
    ['one two\n\n**six ten**', [0, 4], [1, 0]],
    ['one two\n**six ten**', [0, 4], [0, 10]]
  ] as const) {
    open(md);
    pick([...from], [...to]);
    assert.equal(press('insertParagraph'), true, `${md} ${from}`);
  }
});

test('cmd and backspace at a line start joins the lines and keeps their looks', () => {
  for (const [md, left] of [
    ['one two\n\n**six ten**', lines('one two<strong>six ten</strong>')],
    ['{lg|one two}\n\n{lg|six ten}', lines(lg('one twosix ten'))]
  ] as const) {
    open(md);
    pick([1, 0]);
    assert.equal(press('deleteSoftLineBackward'), false, md);
    assert.equal(html(), left, md);
    assert.deepEqual(picked(), [
      [0, 7],
      [0, 7]
    ]);
    pick([0, 3]);
    assert.equal(press('deleteSoftLineBackward'), true, md);
    pick([0, 0]);
    assert.equal(press('deleteSoftLineBackward'), true, md);
  }
});

test('cmd and backspace behind a break in a line takes the break and leaves the space', () => {
  put('<p>we love <br><strong>summer</strong></p>', 'summer');
  assert.equal(press('deleteSoftLineBackward'), false);
  assert.equal(text(), 'we love **summer**');
  assert.deepEqual(picked(), [
    [0, 8],
    [0, 8]
  ]);
  put('<p>we love <br><strong>summer</strong></p>', 'summer', 1);
  assert.equal(press('deleteSoftLineBackward'), true);
});

test('cmd and backspace of safari at a line start joins the lines and leaves the space', () => {
  put('<p>we <strong>love</strong></p><p> summer days</p>', ' summer days');
  const over: [[number, number], [number, number]] = [
    [0, 7],
    [1, 0]
  ];
  assert.equal(press('deleteHardLineBackward', null, over), false);
  assert.equal(text(), 'we **love** summer days');
});

test('a break taken back at the start of a line leaves the space before it', () => {
  put('<p>we <strong>love</strong></p><p> <strong><br>summer</strong> days</p>', '<br>summer', 0, 1);
  assert.equal(press('deleteContentBackward'), false);
  assert.match(html(), /<p>(&nbsp;|\u00a0)<strong>summer/);
  assert.deepEqual(picked(), [
    [1, 0],
    [1, 0]
  ]);
  assert.equal(press('deleteContentBackward'), false);
  assert.equal(text(), 'we **love** **summer** days');
});

test('cmd and backspace inside a line is left to the browser', () => {
  open('{lg|one two}\n\n{lg|six ten}');
  pick([1, 3]);
  assert.equal(press('deleteSoftLineBackward'), true);
});

test('one line of words over a pick is joined by the editor, two lines are left to the browser', () => {
  for (const [words, left] of [
    ['a', false],
    ['a\nb', true]
  ] as const) {
    open('{lg|one}\n\n{lg|two}');
    pick([0, 3], [1, 0]);
    assert.equal(press('insertText', words), left);
  }
});

test('a letter over a break inside a paragraph is written by the editor and keeps both marks', () => {
  open('**one**\n**ten**');
  pick([0, 2], [0, 4]);
  assert.equal(press('insertText', 'q'), false);
  assert.equal(html(), lines('<strong>onq</strong><strong>en</strong>'));
});

test('undo of one letter after enter over a break in front of a large line leaves two lines', () => {
  for (const [from, to] of [
    [[2, 7], [2, 7]],
    [[2, 0], [2, 3]]
  ] as const) {
    open('summer days\n\n{lg|winter nights}\n\nthe end');
    const was = html();
    pick([0, 11], [1, 0]);
    const words = picked();
    assert.equal(press('insertParagraph'), false);
    assert.equal(html(), was);
    pick([...from], [...to]);
    press('insertText', 'k');
    const typed = html();
    undo([2, 0]);
    assert.equal(html(), was);
    undo([0, 0]);
    assert.equal(html(), was);
    assert.equal(text(), 'summer days\n\n{lg|winter nights}\n\nthe end');
    assert.deepEqual(picked(), words);
    redo([0, 0]);
    assert.equal(html(), was);
    redo([0, 0]);
    assert.equal(html(), typed);
  }
});

test('undo of a word typed after enter over a break takes the enter back with its first letter', () => {
  open('summer days\n\n{lg|winter nights}');
  const was = html();
  pick([0, 11], [1, 0]);
  press('insertParagraph');
  for (const [i, letter] of ['k', 'i', 't'].entries()) {
    pick([1, i]);
    press('insertText', letter);
  }
  const typed = html();
  undo([1, 2]);
  undo([1, 1]);
  joinSteps();
  undo([0, 0]);
  assert.equal(html(), was);
  assert.equal(text(), 'summer days\n\n{lg|winter nights}');
  redo([0, 0]);
  assert.match(html(), /k(<[^>]*>)*winter/);
  redo([1, 2]);
  redo([1, 3]);
  assert.equal(html(), typed);
});

test('undo of an enter over a break holds when a left over size is cleaned up after it', () => {
  open('house\n\n{lg|wet road}ummer days\n\nthe end');
  rewrite((all) => all.replace('ummer days', '<span style="font-size: 0.875rem;">ummer days</span>'));
  pick([0, 5], [1, 0]);
  press('insertParagraph');
  pick([2, 7]);
  press('insertText', 'k');
  rewrite((all) => all.replace(' style="font-size: 0.875rem;"', ''));
  undo([2, 7]);
  undo([0, 5]);
  assert.equal(linesOf().join('|'), 'house|wet roadummer days|the end');
  assert.equal(text(), 'house\n\n{lg|wet road}ummer days\n\nthe end');
});

test('undo of a word composed after enter over a break leaves two lines', () => {
  open('summer days\n\n{lg|winter nights}');
  const was = html();
  pick([0, 11], [1, 0]);
  press('insertParagraph');
  const left = html().replace('winter', '日本winter');
  compose('日本', left, [1, 2]);
  joinSteps();
  undo([0, 0]);
  assert.equal(html(), was);
  assert.equal(text(), 'summer days\n\n{lg|winter nights}');
  redo([0, 0]);
  assert.equal(html(), left);
});

test('a composed word chromium takes back in two steps goes back in one', () => {
  open('{lg|summer days}\n\nwinter nights');
  const was = html();
  const [half = '', left = ''] = ['n', '日本'].map((words) => was.replace('winter', `<span data-size="lg">${words}</span>winter`));
  pick([1, 0]);
  composeInTwo(['n', half], ['日本', left], [1, 2]);
  assert.equal(html(), left);
  undo([1, 0]);
  assert.equal(html(), was);
  assert.equal(text(), '{lg|summer days}\n\nwinter nights');
  redo([1, 0]);
  assert.equal(html(), left);
  undo([1, 0]);
  assert.equal(html(), was);
});

test('one undo takes back the later of two equal words composed with other keys', () => {
  open('tea\n\nlove');
  const was = html();
  const typed = (words: string): [string, string] => [words, was.replace('love', `${words}love`)];
  pick([1, 0]);
  composeInTwo(typed('k'), typed('日本'), [1, 2]);
  box().innerHTML = was;
  pick([1, 0]);
  happen('input', { inputType: 'deleteContentBackward', data: null });
  composeInTwo(typed('n'), typed('日本'), [1, 2]);
  undo([1, 0]);
  assert.equal(html(), was);
});

test('two composed words go back with one undo each', () => {
  open('tea\n\nlove');
  const was = html();
  const typed = (from: string, at: string, words: string): [string, string] => [words, from.replace(at, `${words}${at}`)];
  pick([1, 0]);
  composeInTwo(typed(was, 'love', 'n'), typed(was, 'love', '日本'), [1, 2]);
  const one = html();
  pick([0, 0]);
  composeInTwo(typed(one, 'tea', 'k'), typed(one, 'tea', '今日'), [0, 2]);
  undo([0, 0]);
  assert.equal(html(), one);
  undo([1, 0]);
  assert.equal(html(), was);
});

test('a composed word that was undone does not count once its letter is typed and pasted over', () => {
  open('tea\n\nlove');
  const was = html();
  const typed = (words: string): [string, string] => [words, was.replace('love', `${words}love`)];
  pick([1, 0]);
  composeInTwo(typed('n'), typed('日本'), [1, 2]);
  undo([1, 0]);
  pick([1, 0]);
  press('insertText', 'n');
  const letter = html();
  pick([1, 0], [1, 1]);
  press('insertText', '日本');
  pick([1, 2]);
  press('insertText', 'x');
  undo([1, 2]);
  undo([1, 0], [1, 1]);
  assert.equal(html(), letter);
});

test('a break taken back is written by the editor only when it is alone and beside a space', () => {
  put('<p>we<br> summer</p>', 'we<br> summer', 1, 2);
  assert.equal(press('deleteContentBackward'), false);
  assert.equal(text(), 'we summer');
  put('<p>we <br>\u200b<br>summer</p>', 'we <br>\u200b<br>summer', 1, 4);
  assert.equal(press('deleteContentBackward'), true);
  put('<p>we <br>summer</p>', 'we <br>summer', 0, 2);
  assert.equal(press('deleteContentBackward'), true);
});

test('enter over a pick that ends in the second row of a quote leaves the third row in the quote', () => {
  open('one\n\n> aa\n> **six ten**\n> end');
  pick([0, 3], [1, 6]);
  assert.equal(press('insertParagraph'), false);
  assert.equal(text(), 'one\n\n**ten**\n\n> end');
});
