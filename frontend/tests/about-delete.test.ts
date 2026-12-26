import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { type AboutBlock, actsSide, blankBlock, cellPx, wireBlock, without } from '../src/infra/about-blocks.ts';
import { pushed, type Snap, stepped } from '../src/infra/about-presets.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

const at = (id: string, col: number, row: number, w: number, h: number): AboutBlock => blankBlock('text', { id, col, row, w, h });

const BAR = { w: 58, h: 30 };
const CELL = cellPx(800, 16);

function editor(start: Snap) {
  let now = start;
  let past: Snap[] = [];
  let future: Snap[] = [];
  return {
    now: () => now,
    change(next: Snap) {
      past = pushed(past, now, 50);
      future = [];
      now = next;
    },
    undo() {
      const moved = stepped(past, future, now, 50);
      if (!moved) return;
      past = moved.from;
      future = moved.to;
      now = moved.next;
    },
    redo() {
      const moved = stepped(future, past, now, 50);
      if (!moved) return;
      future = moved.from;
      past = moved.to;
      now = moved.next;
    }
  };
}

test('removing a block leaves the others untouched', () => {
  const a = at('a', 1, 1, 4, 4);
  const b = at('b', 5, 1, 4, 4);
  const c = at('c', 1, 5, 8, 2);
  const list = [a, b, c];
  const left = without(list, 'b');
  assert.deepEqual(
    left.map((x) => x.id),
    ['a', 'c']
  );
  assert.equal(left[0], a);
  assert.equal(left[1], c);
  assert.equal(list.length, 3);
  assert.deepEqual(without(list, 'nope'), list);
});

test('undo puts a removed block back in place and redo removes it again', () => {
  const before: Snap = { blocks: [at('a', 1, 1, 4, 4), at('b', 5, 1, 4, 4), at('c', 1, 5, 8, 2)], cols: 16 };
  const e = editor(before);
  e.change({ blocks: without(before.blocks, 'b'), cols: 16 });
  assert.equal(
    e.now().blocks.some((x) => x.id === 'b'),
    false
  );
  e.undo();
  assert.equal(e.now(), before);
  const back = e.now().blocks.find((x) => x.id === 'b');
  assert.deepEqual(back && { col: back.col, row: back.row, w: back.w, h: back.h }, { col: 5, row: 1, w: 4, h: 4 });
  assert.equal(e.now().blocks.indexOf(back as AboutBlock), 1);
  e.redo();
  assert.deepEqual(
    e.now().blocks.map((x) => x.id),
    ['a', 'c']
  );
});

test('the saved payload no longer carries a removed block', () => {
  const list = [at('a', 1, 1, 4, 4), at('b', 5, 1, 4, 4)];
  const wire = without(list, 'b').map(wireBlock);
  assert.deepEqual(
    wire.map((x) => x.id),
    ['a']
  );
  assert.equal(JSON.stringify(wire).includes('"b"'), false);
});

test('the block bar sits inside a block big enough to hold it', () => {
  const big = at('big', 5, 5, 4, 4);
  assert.equal(actsSide([big, at('up', 5, 1, 4, 4)], big, 16, 20, CELL, BAR), 'in');
});

test('a small block puts its bar outside on a free side', () => {
  const small = at('s', 5, 5, 1, 1);
  assert.equal(actsSide([small], small, 16, 20, CELL, BAR), 'above');
  assert.equal(actsSide([small, at('up', 1, 1, 16, 4)], small, 16, 20, CELL, BAR), 'below');
  assert.equal(actsSide([small, at('up', 1, 1, 16, 4), at('down', 1, 6, 16, 4)], small, 16, 20, CELL, BAR), 'right');
  assert.equal(actsSide([small, at('up', 1, 1, 16, 4), at('down', 1, 6, 16, 4), at('r', 6, 5, 11, 1)], small, 16, 20, CELL, BAR), 'left');
  assert.equal(actsSide([small, at('up', 1, 1, 16, 4), at('down', 1, 6, 16, 4), at('r', 6, 5, 11, 1), at('l', 1, 5, 4, 1)], small, 16, 20, CELL, BAR), 'in');
});

test('a small block on the top row never puts its bar above the grid', () => {
  const top = at('t', 3, 1, 8, 1);
  assert.equal(actsSide([top], top, 16, 20, CELL, BAR), 'below');
  const neighbour = at('img', 3, 2, 8, 4);
  assert.notEqual(actsSide([top, neighbour], top, 16, 20, CELL, BAR), 'below');
});

test('the trash clears the selection and delete keys remove the focused block', () => {
  const ed = src('shared-components/about/AboutEditor.tsx');
  assert.match(ed, /const trash = \(id: string\) => \{\s*letGo\(\);\s*touch\(\(list\) => without\(list, id\)\);\s*setSel\(null\);\s*focusTo\.current = '';/);
  assert.match(ed, /<BlockActions[\s\S]*?onRemove=\{\(\) => trash\(actBlock\.id\)\}/);
  assert.match(ed, /<BlockDock b=\{selBlock\}[\s\S]*?onRemove=\{\(\) => trash\(selBlock\.id\)\}/);
  assert.match(ed, /e\.key === 'Delete' \|\| e\.key === 'Backspace'\) && !e\.altKey && !e\.ctrlKey && !e\.metaKey && !e\.shiftKey && !modal && !pick\)/);
  const acts = src('shared-components/about/BlockActions.tsx');
  assert.match(acts, /<Tooltip content="delete"[\s\S]*?id="about-delete"[^>]*aria-label="delete"/);
  assert.match(acts, /border-primaryBlue/);
  assert.doesNotMatch(acts, /title=|shadow|ring-|z-\[|z-\d/);
});

test('remove all blocks lives in the toolbar and asks first', () => {
  const ed = src('shared-components/about/AboutEditor.tsx');
  const button = ed.match(/<Tooltip content="remove all blocks">\s*<button[\s\S]*?<\/button>\s*<\/Tooltip>/)?.[0] ?? '';
  assert.ok(button);
  assert.match(button, /id="about-remove-all"/);
  assert.match(button, /aria-label="remove all blocks"/);
  assert.match(button, /disabled=\{blocks\.length === 0\}/);
  assert.match(button, /onClick=\{\(\) => setWiping\(desk\.turns\)\}/);
  assert.match(button, /<RiDeleteBinLine size=\{14\} aria-hidden \/>/);
  assert.match(button, /enabled:hover:text-decrease/);
  assert.doesNotMatch(button, /title=|shadow|ring-|z-\[|z-\d/);
  assert.ok(ed.indexOf('<AboutSettings') < ed.indexOf('id="about-remove-all"'));
  assert.ok(ed.indexOf('id="about-remove-all"') < ed.indexOf('id="about-undo"'));
  assert.match(
    ed,
    /\{wiping !== null && \(\s*<ConfirmDialog\s*id="about-remove-all-confirm"\s*title="remove all blocks\?"\s*heroIcon=\{RiDeleteBinLine\}\s*heroDanger\s*yes="remove all"\s*no="cancel"\s*onYes=\{\(\) => \{\s*setWiping\(null\);\s*if \(desk\.turns === wiping\) removeAll\(\);/
  );
  const settings = src('shared-components/about/AboutSettings.tsx');
  assert.doesNotMatch(settings, />\s*reset\s*<\/h3>|about-remove-all|remove all|onRemoveAll|ConfirmDialog|setAsking/);
});
