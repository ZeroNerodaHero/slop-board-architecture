import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlToMarkdown, markdownToHtml, MD_MAX } from '../src/infra/about-blocks.ts';
import { box, composeHere, composeInTwo, firstHalf, html, joinSteps, nextFrame, open, pick, press, redo, resize, show, takeOut, text, told, undo } from './fake-editor.ts';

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

for (const [head, line] of [['> a\nb', 1], ['> c\nd\n- e\nf', 3], ['> a\n> b\nc', 1], ['> a\n😀b', 1]] as const)
  test(`an undo never brings back the part of a word that had no room in a text that begins ${JSON.stringify(head)}`, async () => {
    const md = full(head);
    open(md);
    const was = html();
    const start = md.length === [...md].length ? 1 : 3;
    const steps: string[] = [];
    while (counted(text()) > MD_MAX - 2) {
      steps.push(html());
      cut(line, start);
    }
    const less = text();
    const box = html();
    pick([line, start]);
    composeHere('n', 'no', 'not');
    await later();
    const kept = text();
    assert.ok(kept.length <= MD_MAX && kept.includes('no') && !kept.includes('not'), `${kept.length}`);
    assert.equal(told.at(-1), 'words');
    undo([line, start]);
    await later();
    assert.ok(html() === box, 'the refused letter is in the box');
    assert.ok(text() === less);
    assert.equal(told.at(-1), null);
    for (const step of steps.reverse()) {
      undo([line, start], [line, start + 1]);
      await later();
      assert.ok(html() === step, 'not the step before');
    }
    assert.ok(html() === was);
    same(md);
    assert.equal(told.at(-1), null);
    for (let i = 0; i < steps.length; i += 1) redo([line, start]);
    assert.ok(html() === box && text() === less, 'the deletions are not done again');
    redo([line, start + 2]);
    await later();
    assert.ok(text().length <= MD_MAX && htmlToMarkdown(html()) === text(), 'the box and the saved text differ');
  });

test('an undo passes a word that had no room on its way to a text that still counts more than the limit', async () => {
  const md = full('> c\nd\n- e\nf');
  open(md);
  const was = html();
  cut(3, 1);
  const less = html();
  assert.equal(htmlToMarkdown(less).length, MD_MAX + 2);
  pick([3, 1], [3, 6]);
  composeHere('n', 'not', 'nothing');
  await later();
  assert.equal(text().length, MD_MAX);
  assert.ok(text().includes('fnotx'), text().slice(0, 30));
  undo([3, 1], [3, 6]);
  await later();
  assert.ok(html() === less, 'not the text before the word');
  undo([3, 1], [3, 2]);
  await later();
  assert.ok(html() === was);
  same(md);
  assert.equal(told.at(-1), null);
});

test('a cleared full text is back after undo, and a word that had no room before it stays out', async () => {
  const md = full('> a\nb');
  open(md);
  for (let i = 0; i < 3; i += 1) cut(1, 1);
  const less = text();
  pick([1, 1]);
  composeHere('n', 'no', 'not');
  await later();
  const kept = text();
  cut(1, 0, MD_MAX - 5);
  undo([1, 0]);
  await later();
  assert.ok(text() === kept && htmlToMarkdown(html()) === kept);
  undo([1, 1]);
  await later();
  assert.ok(text() === less && htmlToMarkdown(html()) === less);
});

test('words refused in one text do not count in the next one that is opened', async () => {
  const long = full('> a\n> b\nc');
  open(long);
  for (let i = 0; i < 3; i += 1) cut(1, 1);
  show(full('- a\nb'));
  for (let i = 0; i < 3; i += 1) cut(1, 1);
  const less = text();
  pick([1, 1]);
  composeHere('n', 'no', 'not');
  await later();
  undo([1, 1]);
  await later();
  assert.ok(text() === less && htmlToMarkdown(html()) === less);
});

test('the notice goes when an undo passes a refused word and the text is as it was opened', async () => {
  const md = full('> a\nb');
  open(md);
  const was = html();
  pick([1, 1], [1, 6]);
  composeHere('n', 'not', 'nothing');
  await later();
  assert.ok(text().includes('bnoth'), text().slice(0, 30));
  assert.equal(told.at(-1), 'words');
  undo([1, 1], [1, 6]);
  await later();
  assert.ok(html() === was);
  same(md);
  assert.equal(told.at(-1), null);
});

test('an undo in two halves that ends at a refused word goes on to the text before it', async () => {
  const md = full('> a\nb');
  open(md.slice(0, -8) + '\n\n{lg|y}');
  for (let i = 0; i < 3; i += 1) cut(1, 1);
  const less = text();
  const was = html();
  pick([1, 1]);
  composeHere('n', 'no', 'not');
  await later();
  const kept = html();
  assert.ok(kept !== was && !kept.includes('not'));
  const end = [...box().querySelectorAll('p')][0]!.textContent!.length;
  pick([1, end], [2, 0]);
  assert.equal(press('insertParagraph'), false);
  assert.ok(html() === kept);
  joinSteps(1);
  firstHalf(true, [1, 1]);
  assert.ok(html() !== kept && html() !== was, 'no half');
  nextFrame();
  await later();
  assert.ok(html() === was, 'the refused word is in the box');
  assert.ok(text() === less);
});

const typedIn = (was: string, word: string): [string, string] => [word, was.replace('<p>b', `<p>${word}b`)];

test('an undo passes a refused word that the browser keeps in several steps', async () => {
  open(full('> a\nb'));
  for (let i = 0; i < 3; i += 1) cut(1, 1);
  const less = text();
  const was = html();
  pick([1, 0]);
  composeInTwo(typedIn(was, 'not'), typedIn(was, 'nothing'), [1, 7]);
  await later();
  assert.ok(text().includes('nob') && text().length === MD_MAX);
  undo([1, 0]);
  await later();
  assert.ok(html() === was && text() === less);
});

test('an undo of a word the editor took back itself goes on to the text as it was opened', async () => {
  const md = full('> a\nb');
  open(md);
  const first = html();
  cut(1, 1);
  const was = html();
  pick([1, 0]);
  composeInTwo(typedIn(was, 'not'), typedIn(was, 'nothing'), [1, 7]);
  await later();
  assert.ok(html() === was);
  joinSteps();
  ownStep('historyUndo');
  await later();
  assert.ok(html() === first, 'the undo stands still');
  same(md);
  assert.equal(told.at(-1), null);
});

test('a redo does not bring back a refused word that counts as much as the text that was opened', async () => {
  const md = full('> a\nb');
  open(md);
  const first = html();
  cut(1, 1);
  const was = html();
  pick([1, 0]);
  composeInTwo(typedIn(was, 'n'), typedIn(was, 'nothing'), [1, 7]);
  await later();
  joinSteps();
  ownStep('historyUndo');
  await later();
  assert.ok(html() === first);
  redo([1, 1]);
  await later();
  assert.ok(html() === first, 'the refused word is in the box');
  same(md);
});
