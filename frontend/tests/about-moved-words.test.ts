import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, happen, html, open, pick, picked, type Spot, text, told } from './fake-editor.ts';

const { MD_MAX } = await import('../src/infra/about-blocks.ts');

type Heard = { type: string; run: (e: object) => void };

Object.assign(globalThis, { HTMLTextAreaElement: class {} });

const page = document as unknown as { heard: Heard[]; caretRangeFromPoint?: () => Range };

function tell(type: string, about: object) {
  let own = true;
  const target = Object.assign(document.createElement('i'), { closest: () => box() });
  const e = { type, target, dataTransfer: { getData: () => 'words', dropEffect: 'move' }, clientX: 0, clientY: 0, altKey: false, ctrlKey: false, preventDefault: () => (own = false), ...about };
  if (type === 'dragstart') for (const one of page.heard) if (one.type === type) one.run(e);
  happen(type, { ...e, target: box() });
  if (type !== 'dragstart') for (const one of page.heard) if (one.type === type) one.run(e);
  return own;
}

function drag(from: Spot, to: Spot, spot: Spot, about: object = {}, start?: [Node, number]): boolean {
  pick(spot);
  const place = getSelection()!.getRangeAt(0).cloneRange();
  page.caretRangeFromPoint = () => place;
  pick(from, to);
  if (start) getSelection()!.setBaseAndExtent(...start, getSelection()!.focusNode!, getSelection()!.focusOffset);
  tell('dragstart', about);
  const own = tell('drop', about);
  tell('dragend', about);
  return own;
}

const words = () => getSelection()!.getRangeAt(0).toString().replace(/\u00a0/g, ' ');

const TWO = 'moss lark fern\n\nriver otter stone';
const LINES = 'moss lark\n\nfern\n\nriver otter\n\nstone end';

for (const [what, md, from, to, spot, want, chosen] of [
  ['further on in its last line', TWO, [0, 10], [1, 5], [1, 15], 'moss lark otter stofern\n\nriverne'],
  ['to the end of its last line', TWO, [0, 10], [1, 5], [1, 17], 'moss lark otter stonefern\n\nriver'],
  ['right before the last word of its last line', TWO, [0, 10], [1, 5], [1, 12], 'moss lark otter fern\n\nriverstone'],
  ['into its first line', TWO, [0, 10], [1, 5], [0, 7], 'moss lafern\n\nriverrk otter stone'],
  ['to the start of its first line', TWO, [0, 10], [1, 5], [0, 0], 'fern\n\nrivermoss lark otter stone'],
  ['into a line below', LINES, [0, 5], [2, 5], [3, 2], 'moss otter\n\nstlark\n\nfern\n\nriverone end'],
  ['into a line above', LINES, [2, 6], [3, 5], [0, 2], 'mootter\n\nstoness lark\n\nfern\n\nriver end'],
  ['with a whole line between', LINES, [0, 5], [2, 5], [2, 8], 'moss otlark\n\nfern\n\nriverter\n\nstone end'],
  ['from one item into the next', '- moss lark\n- river otter\n- last', [0, 5], [1, 5], [1, 8], '- moss otlark\n- riverter\n- last'],
  ['from an item into a plain line', '- moss lark\n- river otter\n\nlast', [0, 5], [1, 5], [2, 2], '- moss otter\n\nlalark\n\nriverst'],
  ['from a quote into the line below', '> moss lark\n\nriver otter', [0, 5], [1, 5], [1, 8], '> moss otlark\n\nriverter'],
  ['over a soft break', 'moss lark\nriver otter', [0, 5], [0, 14], [0, 17], 'moss otlark\nriverter'],
  ['plain and bold', 'moss lark fern\n\nthe **bold elk** end', [1, 0], [1, 8], [0, 7], 'moss lathe **bold**rk fern\n\n**elk** end'],
  ['bold and plain', 'moss lark fern\n\nthe **bold elk** end', [1, 9], [1, 16], [0, 7], 'moss la**elk** endrk fern\n\nthe **bold**'],
  ['plain and struck', 'moss lark fern\n\nthe ~~bold~~ end', [1, 0], [1, 8], [0, 14], 'moss lark fernthe ~~bold~~\n\nend'],
  ['plain and italic into a bold word', '**moss lark**\n\nthe *elk* end', [1, 0], [1, 7], [0, 7], '**moss la**the *elk***rk**\n\nend'],
  ['plain and a link', 'moss lark\n\nthe [elk](https://x.example/a) end', [1, 0], [1, 7], [0, 2], 'mothe [elk](https://x.example/a)ss lark\n\nend'],
  ['plain and a sized word', 'moss lark\n\nthe {lg|elk} end', [1, 0], [1, 7], [0, 2], 'mothe {lg|elk}ss lark\n\nend'],
  ['plain and bold inside their own line', 'the **bold elk** end moss', [0, 0], [0, 8], [0, 18], '**elk** end mthe **bold**oss'],
  ['into the same marked word', 'the **bold elk** end', [0, 0], [0, 8], [0, 10], '**e**the **boldlk** end'],
  ['with an emoji of several parts at the end', 'moss lark\n\nthe **elk👨‍👩‍👧** end', [1, 0], [1, 15], [0, 2], 'mothe **elk👨‍👩‍👧**ss lark\n\nend']
] as [string, string, Spot, Spot, Spot, string, string?][])
  test(`words moved ${what} arrive whole and are gone from their place`, () => {
    open(md);
    pick(from, to);
    const was = chosen ?? words();
    assert.equal(drag(from, to, spot), false);
    assert.equal(text(), want);
    assert.equal(words(), was);
    assert.deepEqual(told, []);
  });

for (const [what, md, from, to, edge] of [
  ['in one line', 'moss **lark**~~elk~~ **fern** end', [0, 9], [0, 17], 0],
  ['over a line break', 'moss **lark**~~elk~~\n\nriver otter', [0, 9], [1, 5], 0]
] as [string, string, Spot, Spot, number][])
  test(`a pick dropped at its own edge, but in the word before it, stays ${what}`, () => {
    open(md);
    pick(from, to);
    const struck = box().querySelectorAll('s')[0]!.firstChild! as unknown as Node;
    const was = html();
    drag(from, to, from, {}, [struck, edge]);
    assert.equal(html(), was);
    assert.equal(text(), md);
  });

for (const [what, before, from, to, spot, want] of [
  ['at the start of a line', '<p>moss <strong>lark</strong>\u00a0fern otter</p>', [0, 0], [0, 9], [0, 20], '<p>fern ottermoss <strong>lark</strong></p>'],
  ['behind a mark that ends in a space', '<p><strong>bold </strong>x <em>fern</em>\u00a0end</p>', [0, 5], [0, 11], [0, 15], '<p><strong>bold </strong>endx <em>fern</em></p>'],
  ['when only a sign without width is left', '<p>moss <strong>lark</strong>\u200b</p><p>river</p>', [0, 0], [0, 9], [1, 5], '<p>rivermoss <strong>lark</strong></p>']
] as [string, string, Spot, Spot, Spot, string][])
  test(`the place a pick left closes ${what}`, () => {
    open('moss');
    box().innerHTML = before;
    drag(from, to, spot);
    assert.equal(html().replace(/\u200b/g, ''), want);
  });

test('a line that is moved whole leaves no empty line behind', () => {
  open('moss **lark**\n\nriver otter');
  drag([0, 0], [0, 9], [1, 5]);
  assert.equal(html(), '<p>rivermoss <strong>lark</strong> otter</p>');
  open('- moss **lark**\n\nriver otter');
  drag([0, 0], [0, 9], [1, 5]);
  assert.equal(html(), '<p>rivermoss <strong>lark</strong> otter</p>');
});

test('a soft break that lands in a list becomes the next item, which can be saved', () => {
  open('moss lark\nriver otter\n\n- elk one\n- two');
  drag([0, 5], [0, 14], [1, 4]);
  assert.equal(text(), 'moss otter\n\n- elk lark\n- riverone\n- two');
});

test('words moved with the copy key stay in their place too', () => {
  open(TWO);
  drag([0, 10], [1, 5], [1, 15], { altKey: true, ctrlKey: true });
  assert.equal(text(), 'moss lark fern\n\nriver otter stofern\n\nriverne');
});

test('a pick of one look in one line is left to the browser', () => {
  open('moss **bold elk** fern');
  assert.equal(drag([0, 0], [0, 4], [0, 15]), true);
  assert.equal(text(), 'moss **bold elk** fern');
});

test('a pick dropped at its own edge stays', () => {
  open(TWO);
  const was = html();
  assert.equal(drag([0, 10], [1, 5], [1, 5]), false);
  assert.equal(html(), was);
  assert.deepEqual(picked(), [[0, 10], [1, 5]]);
});

test('a move that makes a full box too long is not made and is told', () => {
  const md = `the **bold elk** end ${'a'.repeat(MD_MAX - 21)}`;
  open(md);
  const was = html();
  drag([0, 0], [0, 8], [0, 10]);
  assert.equal(text(), md);
  assert.equal(html(), was);
  assert.deepEqual(picked(), [[0, 0], [0, 8]]);
  assert.deepEqual(told, ['look']);
});

test('lines moved inside a full box that stay as long arrive', () => {
  const md = `${TWO}\n\n${'a'.repeat(MD_MAX - TWO.length - 2)}`;
  open(md);
  drag([0, 10], [1, 5], [1, 15]);
  assert.ok(text().startsWith('moss lark otter stofern\n\nriverne\n\naaa'));
  assert.deepEqual(told, []);
});
