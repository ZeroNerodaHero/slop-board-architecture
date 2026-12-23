import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { type AboutPage, shownBlocks, withoutSocials } from '../src/infra/about-blocks.ts';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const page = read('app/profile/ProfilePage.tsx');
const body = read('app/profile/PhoneProfile.tsx');
const popup = read('shared-components/ProfilePopup.tsx');
const about = read('shared-components/About.tsx');
const bar = read('app/profile/PhoneProfileBar.tsx');

test('a phone profile has no tab row, socials or groups', () => {
  assert.doesNotMatch(body, /role="tab|roveTabs|<Socials|GroupLink|MyGroups|myServersAtom/);
});

test("a phone never draws somebody else's socials", () => {
  assert.match(page, /page=\{mine \? load\.page : withoutSocials\(load\.page\)\}/);
  assert.match(page, /id=\{`profile-\$\{name\}`\}\s+hideSocials=\{mobile && !mine\}/);
  const socials = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/example', label: '' }] };
  const full = { blocks: [{ id: 'a', kind: 'socials' }], socials } as unknown as AboutPage;
  const bare = withoutSocials(full);
  assert.deepEqual(bare.socials, { ...socials, links: [] });
  assert.deepEqual(shownBlocks(bare.blocks, bare.socials.links.length), []);
  assert.equal(full.socials.links.length, 1);
});

test('the phone profile sheet has no tabs and hides their socials', () => {
  assert.match(popup, /shownTab = mobile \? 'about' : tab/);
  assert.match(popup, /\{!mobile && \(\s*<div role="tablist"/);
  assert.match(popup, /\{shownTab === 'about' \? \(/);
  assert.match(popup, /id="profile-popup-about" hideSocials=\{mobile && !mine\}/);
  assert.match(about, /if \(hideSocials\) return withoutSocials\(loaded\)/);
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

test('the draft mark ends where the phone screen ends', () => {
  assert.match(bar, /items-center bg-backgroundSecondary pl-0\.5 pr-0\.5/);
  assert.match(bar, /id="about-edit-draft"\s+aria-hidden\s+className="absolute -right-\[calc\(0\.125rem\+1px\)\]/);
});

test('the phone bar follows the text size', () => {
  assert.doesNotMatch(bar, /(?:text|leading|h)-\[[\d.]+px\]/);
  assert.equal(bar.match(/text-\[0\.9375rem\] font-semibold leading-\[1\.125rem\]/g)?.length, 2);
  assert.match(bar, /text-\[0\.8125rem\] leading-\[1\.125rem\]/);
  assert.match(bar, /ref=\{startRef\} className=\{`h-\[calc\(2\.75rem\+2px\)\]/);
});

test('the phone bar keeps the edit slot after a failed load, and a face waits for a real person', () => {
  assert.match(bar, /\(state === 'page' \|\| state === 'failed'\) && <EditButton/);
  assert.match(bar, /\{real && <PhonePicture/);
  assert.match(bar, /id="profile-line" dir="auto"/);
});
