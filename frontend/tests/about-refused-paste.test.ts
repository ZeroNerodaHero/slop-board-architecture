import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MD_MAX } from '../src/infra/about-blocks.ts';
import { box, happen, html, joinSteps, open, paste, pasteAs, pick, picked, press, redo, takeOut, text, told, undo, type Spot } from './fake-editor.ts';

const LINK = 'https://example.com/a-page-of-mine';
const words = (n: number) => 'a'.repeat(n);

const commands = (run: () => void): string[] => {
  const real = document.execCommand;
  const seen: string[] = [];
  document.execCommand = (name: string, ...rest: [boolean?, string?]) => {
    seen.push(name);
    return real.call(document, name, ...rest);
  };
  try {
    run();
  } finally {
    document.execCommand = real;
  }
  return seen;
};

const PLACES: [name: string, md: string, enter: Spot | null, at: Spot][] = [
  ['on an empty last line', words(MD_MAX - 1), [0, MD_MAX - 1], [1, 0]],
  ['on an empty first line', words(MD_MAX - 1), [0, 0], [0, 0]],
  ['at the start of a line', `ab\n\n${words(MD_MAX - 4)}`, null, [1, 0]],
  ['at the end', words(MD_MAX), null, [0, MD_MAX]],
  ['in the middle of a word', words(MD_MAX), null, [0, 9]]
];

for (const [name, md, enter, at] of PLACES)
  test(`a paste refused ${name} leaves the box, the caret and the undo steps alone`, () => {
    open(md);
    if (enter) {
      pick(enter);
      press('insertParagraph');
    }
    pick(at);
    const [was, saved] = [html(), text()];
    for (const pasted of [LINK, 'one\ntwo']) assert.deepEqual(commands(() => paste(pasted)), [], pasted);
    assert.equal(html(), was);
    assert.equal(text(), saved);
    assert.deepEqual(picked(), [at, at]);
    assert.deepEqual(told, ['words', 'words']);
  });

test('one undo after a refused paste takes back what went in before it, and redo still works', () => {
  open(words(MD_MAX - 1));
  pick([0, 4]);
  press('insertText', 'b');
  const full = html();
  paste(LINK);
  undo([0, 4]);
  assert.equal(text(), words(MD_MAX - 1));
  paste('');
  redo([0, 5]);
  assert.equal(html(), full);
});

test('a paste without words leaves an empty line alone', () => {
  open('one');
  pick([0, 3]);
  press('insertParagraph');
  const was = html();
  assert.deepEqual(commands(() => paste('')), []);
  assert.equal(html(), was);
  assert.deepEqual(told, []);
});

test('a paste of which a part fits still goes in and is told', () => {
  open(words(MD_MAX - 3));
  pick([0, 4]);
  paste('bcdefg');
  assert.equal(text(), `aaaabcd${words(MD_MAX - 7)}`);
  assert.deepEqual(told, ['words']);
});

const dropAt = (at: Spot, words: string) => {
  const dataTransfer = { getData: (type: string) => (type === 'text/plain' ? words : '') };
  const stood = getSelection()!.getRangeAt(0).cloneRange();
  pick(at);
  const place = getSelection()!.getRangeAt(0).cloneRange();
  getSelection()!.setBaseAndExtent(stood.startContainer, stood.startOffset, stood.endContainer, stood.endOffset);
  happen('drop', { dataTransfer });
  happen('beforeinput', { inputType: 'insertFromDrop', data: null, dataTransfer, getTargetRanges: () => [place] });
};

test('a drop refused elsewhere in the box leaves the caret or the pick where it was', () => {
  for (const to of [2, 5] as const) {
    open(`abcdefgh\n\n${words(MD_MAX - 10)}`);
    pick([0, 2], [0, to]);
    const was = html();
    assert.deepEqual(commands(() => dropAt([1, 7], 'elk')), []);
    assert.equal(html(), was);
    assert.deepEqual(picked(), [[0, 2], [0, to]]);
    assert.deepEqual(told, ['words']);
  }
});

test('a drop that is cut puts the caret behind what went in', () => {
  open(`abcdefgh\n\n${words(MD_MAX - 12)}`);
  pick([0, 2]);
  dropAt([1, 7], 'elk');
  assert.equal(text().slice(0, 22), 'abcdefgh\n\naaaaaaaelaaa');
  assert.deepEqual(picked(), [[1, 9], [1, 9]]);
  assert.deepEqual(told, ['words']);
});

test('letters deleted before a paste come back with undo when the engine takes them back with the refused first try', () => {
  open(`elm\n\nqq${words(MD_MAX - 20)}`);
  const first = html();
  pick([0, 1], [0, 3]);
  takeOut('deleteContentBackward', [0, 1], [0, 3]);
  const left = html();
  const real = document.execCommand;
  document.execCommand = (name: string, ...rest: [boolean?, string?]) => {
    if (name === 'undo') joinSteps();
    return real.call(document, name, ...rest);
  };
  try {
    pasteAs('warm wet', `<p>e${words(MD_MAX)}</p>`);
  } finally {
    document.execCommand = real;
  }
  assert.match(text(), /^ewarm/);
  undo([0, 1]);
  assert.equal(html(), left);
  const memory = box().parentElement!.children.at(-1)!;
  assert.equal(memory === box(), false, 'the delete has no undo step of its own');
  const go = (inputType: string, marks: string) => {
    memory.textContent = marks;
    const e = Object.assign(new InputEvent('input', { inputType }), { stopPropagation: () => undefined });
    for (const one of memory.heard) if (one.type === 'input') one.run(e);
  };
  go('historyUndo', '');
  assert.equal(html(), first);
  go('historyRedo', 'x');
  assert.equal(html(), left);
});
