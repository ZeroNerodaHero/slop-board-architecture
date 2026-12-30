import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { box, html, open, pick, picked, press, text } from './fake-editor.ts';

const { boxAgain, boxPicked, forgetPicked, forgetUndone, unboxPicked } = await import('../src/shared-components/about/long-pick.ts');

const page = document as unknown as { execCommand: (name: string, ui?: boolean, value?: string) => boolean; createRange: () => object };
const run = page.execCommand;
const range = page.createRange;
const browser = (name: string) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: name }, configurable: true });
const rows = (count: number) => Array.from({ length: count }, (_, i) => `row${i + 100}`);
const LINES = rows(300);
const PLAIN = LINES.join('\n');
const LETTERS = LINES.join('').length;
const root = () => box() as unknown as HTMLElement;
const pieces = () => [box(), ...box().children].filter((el) => el.nodeName !== 'SPAN').reduce((count, el) => count + el.childNodes.length, 0);
let least = Infinity;
const count = () => void (least = Math.min(least, pieces()));

const LINE = 20;
const topOf = (node: Node) => LINES.indexOf((node.textContent || node.previousSibling?.textContent) ?? '') * LINE;

function view(top: number, high = 50 * LINE) {
  const el = box();
  Object.assign(el, { scrollTop: top, scrollHeight: LINES.length * LINE, clientHeight: high, offsetHeight: high });
  Object.assign(el, { getBoundingClientRect: () => ({ top: 100, height: high / 2 }) });
}

beforeEach(() => {
  browser('Chrome');
  page.createRange = () => {
    let at: Node;
    const made = range() as { selectNode: (node: Node) => void };
    const { selectNode } = made;
    return Object.assign(made, {
      selectNode: (node: Node) => selectNode.call(made, (at = node)),
      getBoundingClientRect: () => ({ top: 100 + (topOf(at) - root().scrollTop) / 2 })
    });
  };
  page.execCommand = function (name, ui, value) {
    if (/^(?:insert|delete)/.test(name)) count();
    return run.call(page, name, ui, value);
  };
});

afterEach(() => {
  forgetPicked(root());
  page.execCommand = run;
  page.createRange = range;
});

function pressed(name: string, md: string, from: [number, number], to: [number, number], ...how: [string, string?]) {
  browser(name);
  open(md);
  view(0);
  pick(from, to);
  least = Infinity;
  box().addEventListener('beforeinput', (e) => (e as Event).defaultPrevented || count());
  press(...how);
  return { html: html(), text: text(), caret: picked() };
}

for (const [name, md, from, to] of [
  ['rows of one paragraph', PLAIN, [0, 2], [0, LETTERS - 2]],
  ['rows of one paragraph, up to a space', `a ${PLAIN} b`, [0, 1], [0, LETTERS + 2]],
  ['paragraphs', LINES.join('\n\n'), [0, 2], [299, 3]],
  ['a list', PLAIN.replace(/^/gm, '- '), [0, 2], [299, 3]],
  ['a paragraph and a quote', `${PLAIN}\n\n${PLAIN.replace(/^/gm, '> ')}`, [0, 2], [1, LETTERS - 2]]
] as const)
  for (const how of [['insertText', 'x'], ['insertParagraph'], ['insertLineBreak']] as [string, string?][])
    test(`the browser takes many picked lines away as a few pieces: ${name}, ${how[0]}`, () => {
      const plain = pressed('Safari', md, [...from], [...to], ...how);
      assert.ok(least > 250, `${least} pieces`);
      const chrome = pressed('Chrome', md, [...from], [...to], ...how);
      assert.ok(least < 50, `${least} pieces`);
      assert.deepEqual(chrome, plain);
    });

test('a pick of a few lines, a caret and a look are left to the browser as they are', () => {
  const md = rows(60).join('\n');
  pressed('Chrome', md, [0, 2], [0, 300], 'insertText', 'x');
  assert.ok(least > 100);
  pressed('Chrome', PLAIN, [0, 2], [0, 2], 'insertText', 'x');
  assert.ok(least > 500);
  open(PLAIN);
  const was = html();
  pick([0, 2], [0, LETTERS - 2]);
  press('formatBold');
  assert.equal(html(), was);
});

const boxes = () => box().querySelectorAll('span').length;

function boxed(md = PLAIN, from: [number, number] = [0, 2], to: [number, number] = [0, LETTERS - 2]) {
  open(md);
  view(0);
  pick(from, to);
  const was = [html(), picked()];
  boxPicked(root());
  return was;
}

test('the lines are put together and taken apart again, and the pick stays', () => {
  const was = boxed();
  assert.equal(boxes(), 1);
  assert.deepEqual(picked(), was[1]);
  unboxPicked(root());
  assert.deepEqual([html(), picked()], was);
});

test('a pick that ends between two lines stays there', () => {
  open(PLAIN);
  view(0);
  const line = box().children[0]!;
  const ends = [line, 2, line, line.childNodes.length - 1] as const;
  const last = line.childNodes.at(-1);
  getSelection()!.setBaseAndExtent(...(ends as unknown as [Node, number, Node, number]));
  boxPicked(root());
  assert.equal(boxes(), 1);
  const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection()!;
  assert.deepEqual([anchorNode === (line as unknown as Node), anchorOffset, focusNode === (line as unknown as Node)], [true, 2, true]);
  assert.ok(line.childNodes[focusOffset] === last);
  unboxPicked(root());
  const now = getSelection()!;
  assert.deepEqual([now.anchorOffset, now.focusOffset], [ends[1], ends[3]]);
});

function undone() {
  const was = boxed();
  const line = box().children[0]!;
  const group = box().querySelector('span')!;
  const next = group.nextSibling;
  group.remove();
  unboxPicked(root());
  assert.equal(boxes(), 0);
  line.insertBefore(group, next);
  unboxPicked(root());
  assert.equal(html(), was[0]);
  return was[0];
}

test('lines that came back with an undo are put together again for the redo', () => {
  const was = undone();
  boxAgain(root());
  assert.equal(boxes(), 1);
  unboxPicked(root());
  assert.equal(html(), was);
});

test('lines that came back stay apart when the box holds other letters, or one of them is gone', () => {
  undone();
  const line = box().children[0]!;
  const { childNodes: kids } = line;
  const last = kids.at(-1) as unknown as { data: string };
  last.data += 'x';
  boxAgain(root());
  assert.equal(boxes(), 0);
  last.data = last.data.slice(0, -1);
  const br = kids.filter((node) => node.nodeName === 'BR')[50]!;
  const next = br.nextSibling;
  br.remove();
  boxAgain(root());
  assert.equal(boxes(), 0);
  line.insertBefore(br, next);
  boxAgain(root());
  assert.equal(boxes(), 1);
  unboxPicked(root());
});

test('lines that came back are forgotten with a new change, lines still away are not', () => {
  undone();
  forgetUndone(root());
  boxAgain(root());
  assert.equal(boxes(), 0);
  boxed();
  const group = box().querySelector('span')!;
  const line = group.parentElement!;
  const next = group.nextSibling;
  group.remove();
  forgetUndone(root());
  line.insertBefore(group, next);
  unboxPicked(root());
  boxAgain(root());
  assert.equal(boxes(), 1);
  unboxPicked(root());
});

test('lines are put together only where the view comes to rest in the same place: the start is in it, or enough text stays below', () => {
  const at = (row: number, to: number, top: number) => {
    open(PLAIN);
    view(top * LINE);
    pick([0, row * 6 + 2], [0, to * 6 + 2]);
    boxPicked(root());
    const made = boxes();
    unboxPicked(root());
    forgetPicked(root());
    return made;
  };
  assert.deepEqual([at(10, 299, 10), at(10, 299, 11), at(10, 299, 250)], [1, 0, 0]);
  assert.deepEqual([at(10, 240, 11), at(10, 240, 200), at(10, 248, 200)], [1, 1, 0]);
});
