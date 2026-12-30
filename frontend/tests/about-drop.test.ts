import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MD_MAX } from '../src/infra/about-blocks.ts';
import { dropHere, elsewhere, engine, happen, html, open, pick, picked, redo, takeOut, text, told, undo } from './fake-editor.ts';

const drop = (words: string) =>
  happen('beforeinput', {
    inputType: 'insertFromDrop',
    data: null,
    dataTransfer: { getData: (type: string) => (type === 'text/plain' ? words : `<b style="color: red;">${words}</b>`) },
    getTargetRanges: () => [getSelection()!.getRangeAt(0).cloneRange()]
  });

test('words dropped from another page come in as words, with the look of their place', () => {
  for (const [md, want] of [
    ['moss fern', 'mosselk fern'],
    ['**moss fern**', '**mosselk fern**'],
    ['*moss fern*', '*mosselk fern*'],
    ['~~moss fern~~', '~~mosselk fern~~'],
    ['{lg|moss fern}', '{lg|mosselk fern}']
  ] as const) {
    open(md);
    pick([0, 4]);
    assert.equal(drop('elk'), false);
    assert.equal(text(), want);
    assert.ok(!html().includes('style='), html());
    undo([0, 4]);
    assert.equal(text(), md);
    redo([0, 7]);
    assert.equal(text(), want);
  }
});

test('words moved inside the box are left to the browser, and only that one time', () => {
  open('moss **elk** fern');
  pick([0, 4]);
  happen('dragstart');
  assert.equal(drop('elk'), true);
  assert.equal(text(), 'moss **elk** fern');
  assert.equal(drop('elk'), false);
  assert.equal(text(), 'mosselk **elk** fern');
});

test('a word moved inside a full box that gets too long there goes back to its place', async () => {
  const md = `moss fern **bold elk** ${'a'.repeat(MD_MAX - 23)}`;
  open(md);
  pick([0, 15], [0, 18]);
  happen('dragstart');
  takeOut('deleteByDrag', [0, 15], [0, 18]);
  assert.equal(text(), md);
  pick([0, 7]);
  assert.equal(drop('elk'), true);
  dropHere('<b>elk</b>');
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(text(), md);
  assert.ok(html().includes('<strong>bold elk</strong>'));
  assert.deepEqual(picked(), [[0, 15], [0, 18]]);
  assert.deepEqual(told, ['look']);
});

test('a word moved inside a full box that still fits moves', () => {
  const rest = 'a'.repeat(MD_MAX - 10);
  open(`moss fern ${rest}`);
  pick([0, 0], [0, 4]);
  happen('dragstart');
  takeOut('deleteByDrag', [0, 0], [0, 4]);
  pick([0, 5]);
  assert.equal(drop('moss'), true);
  dropHere('moss');
  happen('dragend');
  assert.equal(text(), `fernmoss ${rest}`);
  assert.deepEqual(told, []);
});

test('a word dragged out of the box into another field leaves the box', async () => {
  open('moss elk fern');
  pick([0, 5], [0, 8]);
  happen('dragstart');
  takeOut('deleteByDrag', [0, 5], [0, 8]);
  assert.equal(text(), 'moss elk fern');
  await new Promise((done) => setTimeout(done, 5));
  assert.match(text(), /^moss +fern$/);
});

test('an undo and a redo that only the other field hears of are saved as the box shows them', async () => {
  for (const [md, from, to, left] of [
    ['moss elk fern', 5, 8, /^moss +fern$/],
    ['moss **elk** fern', 5, 8, /^moss +fern$/]
  ] as const) {
    open(md);
    pick([0, from], [0, to]);
    happen('dragstart');
    takeOut('deleteByDrag', [0, from], [0, to]);
    await new Promise((done) => setTimeout(done, 5));
    assert.match(text(), left);
    engine.elsewhere = true;
    undo([0, from], [0, to]);
    assert.equal(text(), md);
    redo([0, from]);
    assert.match(text(), left);
    undo([0, from], [0, to]);
    assert.equal(text(), md);
    engine.elsewhere = false;
    assert.deepEqual(told, []);
  }
});

test('an undo in another field that leaves the box alone changes nothing here', () => {
  open('*moss* fern');
  const was = html();
  elsewhere('historyUndo');
  elsewhere('historyRedo');
  assert.equal(text(), '*moss* fern');
  assert.equal(html(), was);
});

test('a drag that began in the box and ended without a drop is forgotten', () => {
  open('moss fern');
  pick([0, 4]);
  happen('dragstart');
  happen('dragend');
  assert.equal(drop('elk'), false);
  assert.equal(text(), 'mosselk fern');
});

test('a dropped thing without words leaves the box alone', () => {
  open('moss fern');
  pick([0, 4]);
  assert.equal(drop(''), false);
  assert.equal(text(), 'moss fern');
  assert.deepEqual(told, []);
});

test('words dropped from another page over the limit are cut and told', () => {
  open('a'.repeat(MD_MAX - 2));
  pick([0, MD_MAX - 2]);
  assert.equal(drop('bbbb'), false);
  assert.equal(text(), `${'a'.repeat(MD_MAX - 2)}bb`);
  assert.deepEqual(told, ['words']);
});

test('lines dropped from windows come in with plain line breaks', () => {
  open('moss');
  pick([0, 4]);
  engine.splits = true;
  assert.equal(drop(' elk\r\nox'), false);
  engine.splits = false;
  assert.equal(text(), 'moss elk\n\nox');
});

test('lines dropped behind a bold word keep the space that follows it', () => {
  engine.splits = true;
  open('we **love** summer');
  pick([0, 7]);
  assert.equal(drop('a\nb'), false);
  engine.splits = false;
  assert.equal(text(), 'we **lovea**\n\nb summer');
});

const dropAs = (words: string, asked: string) => {
  happen('drop', { dataTransfer: { getData: (type: string) => (type === 'text/plain' ? words : '') } });
  return drop(asked);
};

test('dropped lines stay lines where the browser asks with the words glued together', () => {
  engine.splits = true;
  for (const [words, asked, want] of [
    ['one\ntwo', 'onetwo', 'moss one\n\ntwofern'],
    ['one\r\ntwo\r\nsix', 'onetwosix', 'moss one\n\ntwo\n\nsixfern'],
    ['one two', 'one two', 'moss one twofern']
  ] as const) {
    open('moss fern');
    pick([0, 5]);
    assert.equal(dropAs(words, asked), false);
    assert.equal(text(), want);
    undo([0, 5]);
    assert.equal(text(), 'moss fern');
  }
  engine.splits = false;
});

test('a drop gives its own words, never those of the drop before', () => {
  open('moss fern');
  pick([0, 4]);
  dropAs('elk', 'elk');
  assert.equal(text(), 'mosselk fern');
  assert.equal(dropAs('', ''), false);
  assert.equal(text(), 'mosselk fern');
  assert.equal(dropAs('ox', 'ox'), false);
  assert.equal(text(), 'mosselkox fern');
});

test('glued lines at the limit are cut as lines and told', () => {
  engine.splits = true;
  open('a'.repeat(MD_MAX - 5));
  pick([0, MD_MAX - 5]);
  assert.equal(dropAs('b\ncdef', 'bcdef'), false);
  engine.splits = false;
  assert.equal(text(), `${'a'.repeat(MD_MAX - 5)}b\n\ncd`);
  assert.deepEqual(told, ['words']);
});
