import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MD_MAX } from '../src/infra/about-blocks.ts';
import { box, composeHere, html, open, pick, picked, press, text, told, type Spot } from './fake-editor.ts';

const { keptSpot } = await import('../src/shared-components/about/text-room.ts');

const words = (n: number) => 'a'.repeat(n);
const later = () => new Promise((done) => setTimeout(done, 5));

const LINES: [name: string, md: string, at: Spot][] = [
  ['at the start of a line', `ab\n\ncd\n\n${words(MD_MAX - 8)}`, [1, 0]],
  ['at the start of a bold line', `ab\n\n**cd**\n\n${words(MD_MAX - 12)}`, [1, 0]],
  ['at the start of a list line', `- ab\n- cd\n\n${words(MD_MAX - 11)}`, [1, 0]],
  ['at the end of a line', `ab\n\ncd\n\n${words(MD_MAX - 8)}`, [0, 2]],
  ['inside a line', `ab\n\ncd\n\n${words(MD_MAX - 8)}`, [1, 1]],
  ['at the start of the text', words(MD_MAX), [0, 0]],
  ['at the end of the text', `ab\n\n${words(MD_MAX - 4)}`, [1, MD_MAX - 4]]
];

for (const [name, md, at] of LINES)
  test(`a composed word refused ${name} leaves the caret there`, async () => {
    open(md);
    assert.equal(text().length, MD_MAX);
    const was = html();
    pick(at);
    composeHere('n', 'ni', '你');
    await later();
    assert.equal(html(), was);
    assert.equal(text(), md);
    assert.deepEqual(picked(), [at, at]);
    assert.deepEqual(told, ['typed']);
  });

test('the caret goes back to the empty line it stood on, of one or of several', () => {
  for (const line of [1, 2, 3]) {
    open('ab\n\ncd');
    pick([0, 2]);
    for (let i = 0; i < 3; i += 1) press('insertParagraph');
    pick([line, 0]);
    const back = keptSpot(box() as unknown as HTMLElement);
    pick([0, 0]);
    back();
    assert.deepEqual(picked(), [[line, 0], [line, 0]]);
  }
});

test('the caret goes back to the row it stood on after a line break', () => {
  open('ab\ncd');
  const row = box().querySelectorAll('br')[0]!.nextSibling!;
  window.getSelection()!.collapse(row as unknown as Node, 0);
  const back = keptSpot(box() as unknown as HTMLElement);
  pick([0, 0]);
  back();
  assert.equal(window.getSelection()!.anchorNode, row as unknown as Node);
  assert.equal(window.getSelection()!.anchorOffset, 0);
});

test('a pick from the start of a line goes back to that line', () => {
  open('ab\n\ncd\n\nef');
  pick([1, 0], [2, 1]);
  const back = keptSpot(box() as unknown as HTMLElement);
  pick([0, 0]);
  back();
  assert.deepEqual(picked(), [[1, 0], [2, 1]]);
});
