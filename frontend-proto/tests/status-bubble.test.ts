import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const tab = readFileSync(join(import.meta.dirname, '../src/shared-components/user-modal/ProfileTab.tsx'), 'utf8');
const bubble = tab.slice(tab.indexOf('function StatusBubble'), tab.indexOf('const PRESENCE_OPTIONS'));

test('the status bubble sits in the header under the picture, with no block of its own', () => {
  assert.doesNotMatch(tab, /<Block title="status"/);
  assert.ok(tab.indexOf('<StatusBubble') > tab.indexOf('id="profile-avatar-open"'));
  assert.ok(tab.indexOf('<StatusBubble') < tab.indexOf('<Block title="presence"'));
});

test('the bubble saves by itself and has no save button', () => {
  assert.match(bubble, /SAVE_DELAY_MS/);
  assert.match(tab, /const SAVE_DELAY_MS = 800;/);
  assert.match(bubble, /onBlur=\{\(\) => void flush\(\)\}/);
  assert.doesNotMatch(bubble, /profile-save-bio|<Button|SaveTip/);
});

test('the bubble keeps a fixed height and reserves the counter and clear slots', () => {
  assert.match(bubble, /h-16/);
  assert.match(bubble, /used < COUNTER_FROM && 'invisible'/);
  assert.match(bubble, /!live && 'invisible'/);
  assert.match(tab, /const COUNTER_FROM = 100;/);
});

test('the clear x has no tooltip and no title, and a disabled bubble is not dimmed', () => {
  assert.match(bubble, /aria-label="clear"/);
  assert.doesNotMatch(bubble, /Tooltip|title=/);
  assert.doesNotMatch(bubble, /opacity-/);
  assert.match(bubble, /placeholder="status"/);
});

test('the caret points up at the picture centre', () => {
  assert.match(bubble, /-top-1\.5 left-\[23px\]/);
});
