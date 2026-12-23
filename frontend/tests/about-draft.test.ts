import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const about = read('shared-components/About.tsx');
const editor = read('shared-components/about/AboutEditor.tsx');

test('the draft card row is gone', () => {
  assert.doesNotMatch(about, /about-draft-bar|about-draft-edit|draft not published|draftBar/);
  assert.match(about, /onPending\?\.\(Boolean\(d\.changed\)\)/);
  assert.match(about, /onPending\?\.\(left\)/);
});

test('the draft chip sits after redo on every width and keeps its space when hidden', () => {
  assert.match(editor, /const barStart = inBar \? [\s\S]*? : \(\s*<>\s*\{tools\}\s*\{draftChip\}\s*<\/>/);
  assert.match(editor, /id="about-draft" role="status"/);
  assert.match(editor, /!sayNow && 'invisible'/);
  assert.match(editor, /size-2 shrink-0 rounded-control bg-amber-400/);
  assert.match(editor, /changed \? 'draft' : ''/);
  assert.doesNotMatch(editor, /not published yet|max-lg:sr-only/);
});

test('done keeps one width when it turns into publish', () => {
  assert.equal(editor.match(/min-w-\[4\.75rem\]/g)?.length, 1);
  assert.match(editor, /inBar \? 'h-9 w-\[5\.25rem\] shrink-0/);
});
