import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const page = read('app/profile/ProfilePage.tsx');
const body = read('app/profile/PhoneProfile.tsx');
const bar = read('app/profile/PhoneProfileBar.tsx');

test('a phone profile has no tab row, socials or groups', () => {
  assert.doesNotMatch(body, /role="tab|roveTabs|<Socials|GroupLink|MyGroups|myServersAtom/);
});

test("a phone never draws somebody else's socials", () => {
  assert.match(page, /page=\{mine \? load\.page : withoutSocials\(load\.page\)\}/);
  assert.match(page, /socials: \{ \.\.\.page\.socials, links: \[\] \}/);
});

test('the phone bar shows the status as the square on the picture', () => {
  assert.match(read('app/profile/ProfileHeader.tsx'), /<PresenceSquare status=\{presence\} labelled=\{labelled\} className="border-backgroundSecondary" \/>/);
  assert.doesNotMatch(bar, /PRESENCE_WORD|<Word|your profile/);
});

test('the phone bar keeps one height and holds the slots of the editor', () => {
  assert.match(bar, /h-\[calc\(4rem\+var\(--safe-top,0px\)\)\]/);
  assert.equal(bar.match(/h-\[calc\(4rem/g)?.length, 1);
  assert.match(bar, /ref=\{startRef\}/);
  assert.match(bar, /ref=\{endRef\}/);
});
