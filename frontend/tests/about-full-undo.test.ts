import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlToMarkdown, markdownToHtml, MD_MAX } from '../src/infra/about-blocks.ts';
import { box, composeHere, html, open, pick, redo, resize, show, takeOut, text, told, undo } from './fake-editor.ts';

const full = (head: string, over = 0) => {
  const room = MD_MAX + over - [...head].length;
  return head + 'x'.repeat(room);
};
const counted = (md: string) => htmlToMarkdown(markdownToHtml(md)).length;
const same = (md: string) => assert.ok(text() === md, `${text().length} letters, begins ${JSON.stringify(text().slice(0, 30))}`);
const cut = (line: number, from: number, to = from + 1) => {
  pick([line, from], [line, to]);
  takeOut('deleteContentBackward', [line, from], [line, to]);
};

const later = () => new Promise((done) => setTimeout(done, 5));
const ownStep = (inputType: string) => {
  const hidden = box().parentElement!.children.at(-1)!;
  assert.ok(hidden !== box());
  hidden.textContent = 'x'.repeat(hidden.textContent.length + (inputType === 'historyUndo' ? -1 : 1));
  for (const one of hidden.heard) if (one.type === 'input') one.run(Object.assign(new InputEvent('input', { inputType }), { stopPropagation: () => undefined }));
  show(text());
};

for (const head of ['> a\nb', '- a\nb', 'a\n- b', 'a\n> b', '> a\n> b\nc'])
  test(`a full text that begins ${JSON.stringify(head)} is back letter for letter after a deletion and undo`, () => {
    const md = full(head);
    assert.equal(md.length, MD_MAX);
    assert.equal(counted(md), MD_MAX + 1);
    open(md);
    const was = html();
    cut(1, 1);
    assert.ok(text() !== md);
    assert.ok(text().length <= MD_MAX);
    undo([1, 1], [1, 2]);
    assert.ok(html() === was, 'the box is not as it was');
    same(md);
    assert.deepEqual(told, []);
    redo([1, 1]);
    assert.ok(text() !== md && text().length <= MD_MAX);
    undo([1, 1], [1, 2]);
    same(md);
    assert.deepEqual(told, []);
  });

test('several deletions come back one by one where the editor counts more letters than the limit', () => {
  const md = full('> a\nb\n- c\nd');
  assert.equal(counted(md), MD_MAX + 3);
  open(md);
  const was = html();
  for (let i = 0; i < 6; i += 1) cut(3, 1);
  assert.equal(text().length, MD_MAX - 3);
  for (let i = 0; i < 6; i += 1) {
    undo([3, 1], [3, 2]);
    assert.ok(text().length <= MD_MAX, `${i}: ${text().length}`);
  }
  assert.ok(html() === was, 'the box is not as it was');
  same(md);
  assert.equal(told.at(-1) ?? null, null);
});

test('an emptied full text is back after undo', () => {
  const md = full('> a\nb');
  open(md);
  cut(1, 0, MD_MAX - 4);
  assert.equal(text(), '> a');
  undo([1, 0]);
  same(md);
});

test('a full text of faces is back after a deletion and undo', () => {
  const md = '😀'.repeat(MD_MAX);
  open(md);
  cut(0, 0, 12);
  assert.ok(text() === '😀'.repeat(MD_MAX - 6));
  undo([0, 0], [0, 12]);
  same(md);
  assert.deepEqual(told, []);
});

test('a size taken off a full text comes back with undo', () => {
  const md = full('> a\n{lg|b}c');
  open(md);
  const was = html();
  pick([1, 0], [1, 1]);
  resize(2);
  assert.ok(html() !== was);
  const less = text();
  assert.ok(less !== md && less.length <= MD_MAX);
  ownStep('historyUndo');
  assert.ok(html() === was, 'the box is not as it was');
  same(md);
  ownStep('historyRedo');
  assert.ok(text() === less);
});

test('a word that found no room stays out after a redo', async () => {
  const md = full('> a\nb');
  open(md);
  cut(1, 1);
  const less = text();
  assert.equal(less.length, MD_MAX);
  const was = html();
  pick([1, 1]);
  composeHere('n');
  await later();
  assert.ok(text() === less && html() === was);
  redo([1, 2]);
  await later();
  assert.ok(html() === was, 'the word is in the box');
  assert.ok(text() === less);
  assert.equal(told.at(-1), 'typed');
});
