import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const about = read('shared-components/About.tsx');
const editor = read('shared-components/about/AboutEditor.tsx');

test('the draft card row is gone', () => {
  assert.doesNotMatch(about, /about-draft-bar|about-draft-edit|draft not published|draftBar/);
  assert.match(about, /draftWaits\(name\)[\s\S]*onPending\?\.\(waits\)/);
  assert.match(about, /onPending\?\.\(left\)/);
});

test('the draft chip shows only outside a bar and keeps its space when hidden', () => {
  assert.equal(editor.match(/\{draftChip\}/g)?.length, 1);
  assert.match(editor, /\{tools\}\s*\{draftChip\}\s*<span aria-hidden className="ml-auto" \/>/);
  assert.match(editor, /id="about-draft" role="status"/);
  assert.match(editor, /!sayNow && 'invisible'/);
  assert.match(editor, /size-2 shrink-0 rounded-control bg-amber-400/);
  assert.match(editor, /changed \? 'draft' : ''/);
  assert.doesNotMatch(editor, /not published yet|max-lg:sr-only/);
});

test('done keeps one width when it turns into publish', () => {
  assert.match(editor, /compact \? 'h-11 w-\[68px\] shrink-0 [^']*max-\[359px\]:w-\[60px\]'/);
  assert.match(editor, /inBar \? cn\('h-9 w-\[5\.25rem\] shrink-0/);
});

test('a phone bar says the draft to screen readers and shows a failed save in red', () => {
  const end = editor.slice(editor.indexOf('const barEnd = compact'), editor.indexOf('id="about-editor" className'));
  assert.match(end, /id="about-draft" role="status" className="sr-only"/);
  assert.match(editor, /compact && \(retrying \? 'outline-decrease' : sending && 'outline-caution\/50'\)/);
  assert.match(editor, /compact && told !== NOT_SAVED && \(\s*<TextNotice\s*id="about-status-notice"/);
});

test('a save that works on a phone says nothing new and leaves an open notice', () => {
  const end = editor.slice(editor.indexOf('const barEnd = compact'), editor.indexOf('id="about-editor" className'));
  assert.doesNotMatch(end, /saving…/);
  assert.match(editor, /const keepNotice = bar\?\.compact === true;/);
  assert.match(editor, /setStatus\(\(s\) => \(keepNotice && s !== NOT_SAVED \? s : unreadFull\(s\)\)\);/);
});
