import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { engine, happen, html, nextFrame, open, paste, pick, picked, redo, text, undo, firstHalf } from './fake-editor.ts';

const { heldViews } = await import('../src/shared-components/about/long-paste.ts');

const page = document as unknown as { execCommand: (name: string, ui?: boolean, value?: string) => boolean };
const run = page.execCommand;
const browser = (name: string) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: name }, configurable: true });
const rows = (name: string, count: number) => Array.from({ length: count }, (_, i) => `${name}${i}`);
const OLD = rows('old', 40).join('\n');
const FRESH = rows('new', 40);
let writes: string[] = [];

beforeEach(() => {
  writes = [];
  engine.splits = true;
  browser('Chrome');
  page.execCommand = function (name, ui, value) {
    if (name === 'insertText') writes.push(value ?? '');
    return run.call(page, name, ui, value);
  };
});

afterEach(() => {
  engine.splits = false;
  page.execCommand = run;
});

function pasted(name: string, md: string, letters: number, words: string) {
  browser(name);
  open(md);
  pick([0, letters]);
  writes = [];
  paste(words);
  return { html: html(), text: text(), caret: picked(), writes: writes.length };
}

const MIDDLE = rows('old', 20).join('').length + 2;

for (const [name, md, words] of [
  ['plain lines', OLD, FRESH.join('\n')],
  ['a paste that ends with a break', OLD, `${FRESH.join('\n')}\n`],
  ['a paste that ends with empty lines', OLD, `${FRESH.join('\n')}\n\n\n`],
  ['a paste that begins with empty lines', OLD, `\n\n${FRESH.join('\n')}`],
  ['empty lines in between', OLD, FRESH.join('\n\n')],
  ['large lines', `{lg|${OLD}}`, FRESH.join('\n')],
  ['a quote', OLD.replace(/^/gm, '> '), FRESH.join('\n')]
] as const)
  test(`many lines pasted between many are written in three parts and read as one: ${name}`, () => {
    const whole = pasted('Safari', md, MIDDLE, words);
    const parts = pasted('Chrome', md, MIDDLE, words);
    assert.deepEqual([whole.writes, parts.writes], [1, 3]);
    assert.deepEqual({ ...parts, writes: 0 }, { ...whole, writes: 0 });
    assert.equal(text().match(/new\d+/g)?.join('\n'), FRESH.join('\n'));
  });

for (const [name, md, words] of [
  ['a few lines', OLD, FRESH.slice(0, 5).join('\n')],
  ['a few lines below', rows('old', 5).join('\n'), FRESH.join('\n')],
  ['a list', OLD.replace(/^/gm, '- '), FRESH.join('\n')],
  ['only empty lines', OLD, '\n'.repeat(60)]
] as const)
  test(`the browser writes the paste in one part: ${name}`, () => {
    assert.equal(pasted('Chrome', md, 2, words).writes, 1);
  });

test('many lines pasted behind a marked word are written in three parts', () => {
  const marks = document as unknown as { queryCommandState: (name: string) => boolean };
  const plain = marks.queryCommandState;
  marks.queryCommandState = (name) => name === 'bold';
  try {
    assert.equal(pasted('Chrome', `**bold** words\n${OLD}`, 4, FRESH.join('\n')).writes, 3);
  } finally {
    marks.queryCommandState = plain;
  }
  assert.ok(text().includes('new39 words'), text().slice(-400));
});

test('a paste inside a link or in front of one is written in one part', () => {
  const md = `one [link](https://a.example/b)\n${OLD}`;
  for (const letters of [4, 6, 8]) assert.equal(pasted('Chrome', md, letters, FRESH.join('\n')).writes, 1);
  assert.equal(pasted('Chrome', md, 2, FRESH.join('\n')).writes, 3);
});

test('one undo takes the whole paste back and one redo brings it back, and nothing in between is saved', () => {
  open(OLD);
  const was = [html(), text()];
  pick([0, MIDDLE]);
  paste(FRESH.join('\n'));
  const now = [html(), text()];
  const caret = picked();
  assert.equal(writes.length, 3);
  firstHalf(true, [0, 0]);
  assert.notEqual(html(), was[0]);
  assert.equal(text(), now[1]);
  nextFrame();
  assert.deepEqual([html(), text()], was);
  firstHalf(false, [0, 0]);
  assert.equal(text(), was[1]);
  nextFrame();
  assert.deepEqual([html(), text()], now);
  assert.deepEqual(picked(), caret);
  undo([0, 0]);
  assert.deepEqual([html(), text()], was);
});

test('a key pressed before the next frame finishes the undo of a long paste', () => {
  open(OLD);
  const was = html();
  pick([0, MIDDLE]);
  paste(FRESH.join('\n'));
  firstHalf(true, [0, 0]);
  happen('keydown', { key: 'Shift' });
  assert.equal(html(), was);
  nextFrame();
  assert.equal(html(), was);
});

test('two long pastes are two steps', () => {
  open(OLD);
  const was = html();
  pick([0, MIDDLE]);
  paste(FRESH.join('\n'));
  const one = html();
  pick([0, 2]);
  paste(rows('more', 40).join('\n'));
  const two = html();
  undo([0, 0]);
  assert.equal(html(), one);
  undo([0, 0]);
  assert.equal(html(), was);
  redo([0, 0]);
  assert.equal(html(), one);
  redo([0, 0]);
  assert.equal(html(), two);
});

function scroller(top: number, most: number) {
  const heard = new Set<() => void>();
  let at = top;
  const el = {
    parentElement: null,
    scrollLeft: 0,
    most,
    get scrollTop() {
      return Math.min(at, el.most);
    },
    scrollTo(to: { top: number }) {
      at = Math.min(to.top, el.most);
      heard.forEach((tell) => tell());
    },
    addEventListener: (_: string, tell: () => void) => heard.add(tell),
    removeEventListener: (_: string, tell: () => void) => heard.delete(tell),
    heard
  };
  return el;
}

const rootOf = (el: ReturnType<typeof scroller>) => el as unknown as HTMLElement;

test('the view stays where it was before a step in parts', () => {
  const el = scroller(300, 900);
  const views = heldViews();
  views.look(rootOf(el));
  el.scrollTo({ top: 20 });
  views.show(true);
  assert.equal(el.scrollTop, 300);
  assert.equal(el.heard.size, 0);
});

test('a view cut short by the undo comes back with the redo', () => {
  const el = scroller(900, 900);
  const views = heldViews();
  views.look(rootOf(el));
  el.most = 400;
  views.show(true);
  assert.equal(el.scrollTop, 400);
  views.look(rootOf(el));
  el.scrollTo({ top: 20 });
  views.lookAgain();
  el.most = 900;
  views.show(false);
  assert.equal(el.scrollTop, 900);
  assert.equal(el.heard.size, 0);
});

test('a view cut short is forgotten when the box is scrolled', () => {
  const el = scroller(900, 900);
  const views = heldViews();
  views.look(rootOf(el));
  el.most = 400;
  views.show(true);
  el.scrollTo({ top: 100 });
  el.scrollTo({ top: 400 });
  views.look(rootOf(el));
  el.most = 900;
  views.show(false);
  assert.equal(el.scrollTop, 400);
});
