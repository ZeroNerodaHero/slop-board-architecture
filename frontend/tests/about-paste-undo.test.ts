import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { box, engine, happen, html, open, pageOf, pasteAs, pick } from './fake-editor.ts';

const LINES = '<p>one twoa</p><p>b</p>';
const BARE = '<p><strong style="font-size: 17.5px;">six ten</strong></p>';
const NAMED = '<p><strong><span data-size="lg" data-inner="">six ten</span></strong></p>';
const beforeUndo = () => happen('beforeinput', { inputType: 'historyUndo', data: null, getTargetRanges: () => [] });
const after = (inputType: string) => happen('input', { inputType, data: null });
const later = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  engine.styles = true;
  open('one two\n\n{lg|**six ten**}');
  pick([0, 7], [1, 0]);
  pasteAs('a\nb\n', LINES + BARE);
  assert.equal(html(), LINES + NAMED);
});

test('undo of a paste finds the lines as the browser left them, and the size mark is back after undo and redo', () => {
  beforeUndo();
  assert.equal(html(), LINES + BARE);
  const last = box().children.at(-1)!;
  last.remove();
  after('historyUndo');
  assert.equal(html(), LINES);
  box().append(last);
  after('historyRedo');
  assert.equal(html(), LINES + NAMED);
});

test('the size mark is back at once when the undo took something else', () => {
  beforeUndo();
  after('historyUndo');
  assert.equal(html(), LINES + NAMED);
});

test('the size mark is back when no undo follows', async () => {
  beforeUndo();
  assert.equal(html(), LINES + BARE);
  await later();
  assert.equal(html(), LINES + NAMED);
});

test('the size mark stays in when the lines are not as the paste left them', () => {
  box().append(...pageOf('<p>end</p>').childNodes);
  beforeUndo();
  assert.equal(html(), `${LINES}${NAMED}<p>end</p>`);
});
