import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { engine, happen, html, nextFrame, open, paste, pick, picked, redo, text, undo, firstHalf } from './fake-editor.ts';

const { heldViews } = await import('../src/shared-components/about/long-paste.ts');
const { halfShot, shotOf, stepTo } = await import('../src/shared-components/about/undo-steps.ts');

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

function pasted(name: string, md: string, letters: number, words: string, to: [number, number] = [0, letters]) {
  browser(name);
  open(md);
  pick([0, letters], to);
  const was = [html(), picked()];
  writes = [];
  paste(words);
  return { was, html: html(), text: text(), caret: picked(), writes: writes.length };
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

const LOUD = OLD.replaceAll('old2', '**old2**');
const START = rows('old', 20).join('').length;

for (const [name, md, from, to, words] of [
  ['the middle of a word', OLD, MIDDLE, MIDDLE + 2, FRESH.join('\n')],
  ['a whole line', OLD, START, START + 5, FRESH.join('\n')],
  ['three lines', OLD, START, START + 15, FRESH.join('\n')],
  ['a word, with empty lines around', OLD, MIDDLE, MIDDLE + 2, `\n${FRESH.join('\n\n')}\n\n`],
  ['a bold word', LOUD, START, START + 4, FRESH.join('\n')],
  ['a bold word and the plain one behind it', LOUD, START + 1, START + 8, FRESH.join('\n')]
] as const)
  test(`many lines pasted over ${name} are written in three parts and read as one, and are one step`, () => {
    const whole = pasted('Safari', md, from, words, [0, to]);
    const parts = pasted('Chrome', md, from, words, [0, to]);
    assert.deepEqual([whole.writes, parts.writes], [1, 3]);
    assert.deepEqual({ ...parts, writes: 0 }, { ...whole, writes: 0 });
    undo([0, from], [0, to]);
    assert.deepEqual([html(), picked()], parts.was);
    redo([0, 0]);
    assert.equal(html(), parts.html);
  });

test('many lines pasted over a pick that ends in the next block are written in three parts', () => {
  const md = `one two\n\n${OLD}`;
  const whole = pasted('Safari', md, 4, FRESH.join('\n'), [1, 2]);
  const parts = pasted('Chrome', md, 4, FRESH.join('\n'), [1, 2]);
  assert.deepEqual([whole.writes, parts.writes], [1, 3]);
  assert.deepEqual({ ...parts, writes: 0 }, { ...whole, writes: 0 });
});

test('a pick that holds all the lines below is written over in one part', () => {
  assert.equal(pasted('Chrome', OLD, 2, FRESH.join('\n'), [0, OLD.replaceAll('\n', '').length]).writes, 1);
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

test('a paste inside a link or in front of one is written in one part, and over a pick there only with empty lines', () => {
  const md = `one [link](https://a.example/b)\n${OLD}`;
  for (const letters of [4, 6, 8]) assert.equal(pasted('Chrome', md, letters, FRESH.join('\n')).writes, 1);
  assert.equal(pasted('Chrome', md, 2, FRESH.join('\n')).writes, 3);
  for (const [from, to] of [[4, 8], [2, 6], [6, 8], [1, 4]] as const) assert.deepEqual([FRESH.join('\n'), FRESH.join('\n\n')].map((words) => pasted('Chrome', md, from, words, [0, to]).writes), [3, 1]);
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

const other = (html: string) => html.replaceAll(' ', '&nbsp;').replaceAll('two', '<span>two</span>');

for (const [name, was, first, most, now] of [
  ['new lines', '<p>one two</p>', '<p>one a</p><p>c two</p>', '<p>one a</p><p>b</p><p>c two</p>', '<p>one a</p><p>b</p><p>c</p><p>d two</p>'],
  ['the picked lines and one more', '<p>a a</p><p>b</p><p>c two</p>', '<p>a a</p><p>c two</p>', '<p>a a</p><p>b</p><p>c two</p>', '<p>a a</p><p>b</p><p>c</p><p>d two</p>'],
  ['two of the picked lines first', '<p>a a<br>c two</p>', '<p>a a</p><p>c two</p>', '<p>a a</p><p>b</p><p>c two</p>', '<p>a a</p><p>b</p><p>c</p><p>d two</p>']
] as const)
  for (const [how, seen] of [['the same', (html: string) => html], ['with its spaces written in another way', other]] as const)
    test(`a long paste is taken back and done again part by part: ${name}, ${how}`, () => {
      const step = { was: shotOf(was), now: shotOf(now), halves: [], rows: [halfShot(first), halfShot(most)], ends: [halfShot(was), halfShot(now)] as [number, number] };
      const [picks, ahead] = [[step], [] as (typeof step)[]];
      const go = (states: string[], back: boolean) => states.map((html, i) => stepTo(picks, ahead, states[i - 1] ?? (back ? now : was), seen(html), back)).map((to) => (typeof to === 'string' ? to : to?.to === step));
      assert.deepEqual(go([most, first, was], true), ['half', 'half', true]);
      assert.deepEqual([picks.length, ahead.length], [0, 1]);
      assert.deepEqual(go([first, most, now], false), ['half', 'half', true]);
      assert.deepEqual([picks.length, ahead.length], [1, 0]);
    });

test('lines pasted over the same lines and one more are one step', () => {
  open(OLD);
  const states = [html()];
  const same = rows('item', 31);
  pick([0, MIDDLE]);
  paste(`\n${same.slice(0, -1).join('\n')}`);
  states.push(html());
  pick([1, 0], [30, 6]);
  writes = [];
  paste(same.join('\n'));
  assert.equal(writes.length, 3);
  states.push(html());
  for (const at of [1, 0]) {
    undo([0, 0]);
    assert.equal(html(), states[at]);
  }
  for (const at of [1, 2]) {
    redo([0, 0]);
    assert.equal(html(), states[at]);
  }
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
