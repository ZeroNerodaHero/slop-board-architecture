import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, composeHere, engine, html, open, paste, picked, press, redo, text, undo, type Spot } from './fake-editor.ts';

const browser = (userAgent: string) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } });
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';
const FROM: Spot = [0, 3];
const TO: Spot = [1, 5];

const wordAt = (word: string) => box().all.find((one) => 'data' in one && String(one.data).startsWith(word)) as unknown as Text;
const startsAt = () => (getSelection()!.getRangeAt(0).startContainer as Text).data.slice(0, 3);

const TEXTS: [name: string, md: string, line: (words: string) => string][] = [
  ['plain words', 'one\ntwo cat\n\nthree dog', (words) => `one\n${words}`],
  ['italic words', 'one\n*two* cat\n\n*three* dog', (words) => `one\n${words.replace(/N\w*|日本/g, '*$&*')}`],
  ['quoted words', '> one\n> two cat\n\n> three dog', (words) => `> one\n> ${words.replaceAll('\n\n', '\n\n> ')}`],
  ['words of a longer line', 'one\ntwo cat\n\nthree dog\nfour', (words) => `one\n${words}\n\nfour`]
];
const WAYS: [name: string, act: () => void, left: string][] = [
  ['a letter typed', () => void press('insertText', 'N'), 'N dog'],
  ['backspace', () => void press('deleteContentBackward'), 'dog'],
  ['delete', () => void press('deleteContentForward'), 'dog'],
  ['a cut', () => void press('deleteByCut'), 'dog'],
  ['a line pasted', () => paste('NEW'), 'NEW dog'],
  ['a composed word', () => composeHere('n', 'に', '日本'), '日本 dog'],
  ['a composed word given up', () => composeHere('n', 'に', ''), 'dog'],
  ['two lines pasted', () => paste('NEW\nNEX'), 'NEW\n\nNEX dog']
];

for (const [name, agent] of [
  ['chromium', CHROME],
  ['webkit', SAFARI]
] as const) {
  for (const [what, md, line] of TEXTS)
    for (const [how, act, left] of WAYS) {
      if (what === 'italic words' && how === 'two lines pasted') continue;
      test(`${name}: ${how} over ${what} from behind a line break into the next line keeps the break`, () => {
        browser(agent);
        Object.assign(engine, { splits: true, shows: true });
        open(md);
        const was = html();
        getSelection()!.setBaseAndExtent(wordAt('two'), 0, wordAt('three'), 5);
        act();
        assert.equal(text(), line(left));
        const now = html();
        for (let i = 0; i < 3 && html() !== was; i += 1) undo([0, 0]);
        assert.equal(html(), was);
        assert.equal(text(), md);
        assert.deepEqual(picked(), [FROM, TO]);
        assert.equal(startsAt(), 'two');
        for (let i = 0; i < 3 && html() !== now; i += 1) redo([0, 0]);
        assert.equal(html(), now);
      });
    }
  for (const [what, md, left, last] of [
    ['bold words into plain ones', 'one\n**two cat**\n\nthree dog', '<strong>NEW</strong>', '&nbsp;dog'],
    ['plain words into bold ones', 'one\ntwo cat\n\n**three dog**', 'NEW', '<strong>&nbsp;dog</strong>']
  ] as const)
    test(`${name}: a line and a line break pasted over ${what} from behind a line break keep the space in front of the next word`, () => {
      browser(agent);
      Object.assign(engine, { splits: true, shows: true });
      open(md);
      const was = html();
      getSelection()!.setBaseAndExtent(wordAt('two'), 0, wordAt('three'), 5);
      paste('NEW\n');
      const now = html();
      assert.equal(now.replace('<strong></strong>', ''), `<p>one<br>${left}</p><p>${last}</p>`);
      for (let i = 0; i < 3 && html() !== was; i += 1) undo([0, 0]);
      assert.equal(html(), was);
      assert.equal(text(), md);
      assert.deepEqual(picked(), [FROM, TO]);
      for (let i = 0; i < 3 && html() !== now; i += 1) redo([0, 0]);
      assert.equal(html(), now);
    });
}
