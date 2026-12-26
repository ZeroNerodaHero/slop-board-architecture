import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, open } from './fake-editor.ts';

const { keepLook } = await import('../src/shared-components/about/text-room.ts');

const texts = (node: Node): Node[] => (node.nodeName === '#text' ? [node] : [...node.childNodes].flatMap(texts));

function resets(md: string, on: string[], offset = 0, end = offset, drawn = '', beside = false): number {
  open(md);
  if (drawn) box().innerHTML = drawn;
  const root = box() as unknown as HTMLElement;
  const word = texts(root).at(-1)!;
  const s = window.getSelection()!;
  s.setBaseAndExtent(word, offset, word, end);
  if (beside) s.collapse(root.childNodes[0]!, 2);
  const { queryCommandState } = document;
  const { collapse } = s;
  let count = 0;
  document.queryCommandState = (command) => on.includes(command);
  s.collapse = () => void (count += 1);
  try {
    keepLook(root);
  } finally {
    document.queryCommandState = queryCommandState;
    s.collapse = collapse;
  }
  return count;
}

for (const [md, command] of [
  ['**green**', 'bold'],
  ['*green*', 'italic'],
  ['~~green~~', 'strikeThrough'],
  ['- **green**', 'bold']
] as const) {
  test(`the caret is put back before ${md} when the next letter would lose its look`, () => assert.equal(resets(md, []), 1));
  test(`the caret stays before ${md} when the next letter has its look`, () => assert.equal(resets(md, [command]), 0));
}

test('one missing look of two is enough', () => assert.equal(resets('***green***', ['bold']), 1));
test('a plain word leaves the caret alone', () => assert.equal(resets('green', ['italic']), 0));
test('a caret inside the word is left alone', () => assert.equal(resets('**green**', [], 2), 0));
test('a picked word is left alone', () => assert.equal(resets('**green**', [], 0, 5), 0));

for (const [style, command] of [
  ['font-weight: bold;', 'bold'],
  ['font-style: italic;', 'italic'],
  ['text-decoration: line-through;', 'strikeThrough']
] as const)
  test(`a link with ${style} counts as marked`, () => {
    const drawn = `<p><a href="https://x.example/a" style="${style}">green</a></p>`;
    assert.equal(resets('green', [], 0, 0, drawn), 1);
    assert.equal(resets('green', [command], 0, 0, drawn), 0);
  });

test('a caret beside a marked link after two breaks is put into the link', () => {
  const drawn = '<p><br><br><a href="https://x.example/a" style="font-weight: bold;">green</a></p>';
  assert.equal(resets('green', [], 0, 0, drawn, true), 1);
});

test('a caret beside a break is left alone', () => assert.equal(resets('green', [], 0, 0, '<p><br><a href="https://x.example/a"><b>green</b></a><br><br></p>', true), 0));

test('a break before the word makes the next one a step of its own', () => {
  assert.equal(resets('green', ['bold'], 0, 0, '<p>day<br><b>green</b></p>'), 1);
  assert.equal(resets('green', ['italic'], 0, 0, '<p>day<br>green</p>'), 0);
  assert.equal(resets('green', ['bold'], 0, 0, '<p>day<br></p><p><b>green</b></p>'), 0);
});
