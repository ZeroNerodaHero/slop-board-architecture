import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlToMarkdown, markdownToHtml, MD_MAX } from '../src/infra/about-blocks.ts';
import { composeHere, open, pick, press, takeOut, text, told, undo } from './fake-editor.ts';

const address = (i: number) => `https://x.example/songs/${100_000 + i}`;
const list = (n: number) => Array.from({ length: n }, (_, i) => address(i)).join('\n');
const again = (md: string) => htmlToMarkdown(markdownToHtml(md));
const cut = (from: number, to: number) => {
  pick([0, from], [0, to]);
  takeOut('deleteContentBackward', [0, from], [0, to]);
};

test('a list of web addresses is no longer after it was opened', () => {
  assert.equal(address(0).length, 30);
  for (const md of [list(160), list(MD_MAX / 32), list(160).replaceAll('\n', ' '), list(160).replaceAll('\n', '\n\n')]) assert.equal(again(md), md);
});

test('an address keeps its short form in marks, sizes, lists and next to signs', () => {
  const one = 'https://x.example/_a_/b_(c)?v=-_d';
  for (const md of [
    `~~${one}~~`,
    `*see ${one} now*`,
    `**see ${one} now**`,
    `{lg|${one}}`,
    `- ${one}\n- {sm|see ${one}}`,
    `> ${one}`,
    `## ${one}`,
    `(${one}), ${one}.`,
    'https://x.example',
    'https://ü.example/é'
  ])
    assert.equal(again(md), md);
  assert.equal(again(`[${address(1)}](${address(1)}) and`), `${address(1)} and`);
  assert.equal(again('[https://x.example](https://x.example/) and'), 'https://x.example and');
});

test('a link keeps its long form where the bare address would be drawn differently', () => {
  const [one, two] = [address(1), address(2)];
  for (const md of [`[${one}](${one})word`, `[${one}](${one}),[${two}](${two})word`, `word[${one}](${one})`, `[${one}](${two})`, `[more](${one})`]) {
    assert.equal(again(md), md);
    assert.equal(markdownToHtml(again(md)), markdownToHtml(md));
  }
});

test('one link that has to stay long does not keep the others long', () => {
  const md = Array.from({ length: 100 }, (_, i) => (i === 41 ? `[${address(i)}](${address(i)})word` : address(i))).join(' ');
  assert.equal(again(md), md);
});

test('a word taken out of a box with many addresses is saved', () => {
  open(`hello\n${list(300)}`);
  cut(0, 5);
  assert.equal(text(), list(300));
  assert.deepEqual(told, []);
});

const over = 'a'.repeat(MD_MAX + 20);

test('a deletion that leaves a box over the limit is told, and saved as soon as it fits', () => {
  open(over);
  cut(0, 5);
  assert.equal(text(), over);
  assert.deepEqual(told, ['look']);
  cut(0, 5);
  assert.deepEqual(told, ['look']);
  cut(0, 10);
  assert.equal(text(), 'a'.repeat(MD_MAX));
  assert.deepEqual(told, ['look', null]);
});

test('a composed word that leaves a box over the limit is told', () => {
  open(over);
  pick([0, 0], [0, 9]);
  composeHere('b', 'bc');
  assert.equal(text(), over);
  assert.deepEqual(told, ['look']);
});

test('a change of nothing in a box over the limit is not told', () => {
  open(over);
  pick([0, 0]);
  composeHere('');
  assert.deepEqual(told, []);
});

test('a letter that finds no room and then a deletion are both told', () => {
  open(over);
  pick([0, 3]);
  press('insertText', 'b');
  assert.deepEqual(told, ['typed']);
  cut(0, 1);
  assert.equal(text(), over);
  assert.deepEqual(told, ['typed', 'look']);
});

test('a box whose letters the server still takes is saved after a deletion', () => {
  const faces = '😀'.repeat(MD_MAX - 10);
  open(`hello${faces}`);
  cut(0, 5);
  assert.equal(text(), faces);
  assert.deepEqual(told, []);
  undo([0, 0]);
  assert.ok(text() === `hello${faces}`, 'the word is not back');
  assert.deepEqual(told, []);
});
