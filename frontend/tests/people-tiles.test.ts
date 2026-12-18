import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('the whole people tile opens the profile while follow stays on top', () => {
  const page = src('app/people/PeoplePage.tsx');
  assert.match(page, /cn\(CARD_LINK, 'relative /);
  assert.match(page, /size="card"\s+stretch\s*\/>/);
  assert.match(page, /<FollowButton[^>]*className="relative /);
});

test('a stretched person row covers its tile and skips its own focus border', () => {
  const row = src('shared-components/PersonRow.tsx');
  assert.match(row, /stretch \? "after:absolute after:inset-0 after:content-\[''\]" : 'focus-visible:border-primaryBlue'/);
  assert.doesNotMatch(src('app/explore/ExplorePage.tsx'), /\bstretch\b/);
});

test('a person card holding a follow button is a dialog, not a tooltip', () => {
  const card = src('shared-components/PersonCard.tsx');
  assert.match(card, /const interactive = pressable \|\| !!below \|\| !!follow;/);
  assert.match(card, /role=\{interactive \? 'dialog' : 'tooltip'\}/);
  assert.match(card, /aria-label=\{interactive \? person\.name : undefined\}/);
});

test('keyboard focus on a following button shows unfollow', () => {
  const button = src('shared-components/FollowButton.tsx');
  assert.match(button, /const unfollowing = following && \(hover \|\| focus\);/);
  assert.equal(button.match(/onFocus=\{\(e\) => setFocus\(e\.currentTarget\.matches\(':focus-visible'\)\)\}/g)?.length, 2);
  assert.match(button, /\(!following \|\| unfollowing\) && 'invisible'/);
});
