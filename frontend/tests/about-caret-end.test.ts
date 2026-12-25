import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, html, open, press } from './fake-editor.ts';

const { caretToEnd } = await import('../src/shared-components/about/text-room.ts');

const caret = () => {
  caretToEnd(box() as unknown as HTMLElement);
  const { anchorNode, anchorOffset } = window.getSelection()!;
  return [anchorNode?.nodeName, anchorNode?.textContent, anchorOffset];
};

for (const [md, last] of [
  ['ab', 'ab'],
  ['one\n\ntwo', 'two'],
  ['one\ntwo', 'two'],
  ['**ab**', 'ab'],
  ['{lg|**ab**}', 'ab'],
  ['- one\n- two', 'two'],
  ['> one\n> two', 'two'],
  ['see [shop](https://x.example/a)', 'shop']
] as const)
  test(`the caret goes into the last words of ${JSON.stringify(md)}`, () => {
    open(md);
    assert.deepEqual(caret(), ['#text', last, last.length]);
  });

test('the caret goes into an empty text', () => {
  open('');
  assert.equal(caret()[2], 0);
});

test('the caret goes to the empty last line, not to the words above it', () => {
  open('one');
  caretToEnd(box() as unknown as HTMLElement);
  press('insertParagraph');
  assert.equal(html(), '<p>one</p><p><br></p>');
  assert.deepEqual(caret(), ['P', '', 0]);
});
