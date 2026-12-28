import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { type AboutPage, shownBlocks, withoutSocials } from '../src/infra/about-blocks.ts';
import { STACK_IDS } from '../src/infra/window-stack.ts';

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
  assert.match(page, /page=\{mine \|\| !mobile \? load\.page : withoutSocials\(load\.page\)\}/);
  assert.match(page, /id=\{`profile-\$\{name\}`\}\s+hideSocials=\{mobile && !mine\}/);
  const socials = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/example', label: '' }] };
  const full = { blocks: [{ id: 'a', kind: 'socials' }], socials } as unknown as AboutPage;
  const bare = withoutSocials(full);
  assert.deepEqual(bare.socials, { ...socials, links: [] });
  assert.deepEqual(shownBlocks(bare.blocks, bare.socials.links.length), []);
  assert.equal(full.socials.links.length, 1);
});

test('the profile popup has no tabs and its phone sheet hides their socials', () => {
  assert.doesNotMatch(popup, /tablist|<Socials/);
  assert.match(popup, /id="profile-popup-about"\s+hideSocials=\{mobile && !mine\}/);
  assert.match(about, /if \(hideSocials\) return withoutSocials\(loaded\)/);
});

test('the phone bar shows the status as the square on the picture', () => {
  assert.match(read('app/profile/ProfileHeader.tsx'), /<PresenceSquare status=\{presence\} labelled=\{labelled\} className="border-backgroundSecondary" \/>/);
  assert.doesNotMatch(bar, /PRESENCE_WORD|<Word|your profile/);
});

test('the phone bar keeps one height and holds the slots of the editor', () => {
  assert.match(bar, /h-\[calc\(3\.5rem\+var\(--safe-top,0px\)\)\]/);
  assert.equal(bar.match(/h-\[calc\(3\.5rem/g)?.length, 1);
  assert.match(bar, /ref=\{startRef\}/);
  assert.match(bar, /ref=\{endRef\}/);
});

test('the draft mark sticks out by its half, left of your picture', () => {
  assert.match(bar, /id="about-edit"[^>]*dotClassName="-right-\[calc\(0\.125rem\+1px\)\]/s);
});

test('the phone bar follows the text size', () => {
  assert.doesNotMatch(bar, /(?:text|leading|h)-\[[\d.]+px\]/);
  assert.match(bar, /NAME = 'truncate text-\[0\.9375rem\] font-semibold leading-\[1\.125rem\]'/);
  assert.equal(bar.match(/id="profile-title" className=\{NAME\}/g)?.length, 2);
  assert.match(bar, /text-\[0\.8125rem\] leading-\[1\.125rem\]/);
  assert.match(bar, /ref=\{startRef\} className=\{`h-\[calc\(2\.75rem\+2px\)\]/);
});

test('the phone bar keeps the edit slot after a failed load, and a face waits for a real person', () => {
  assert.match(bar, /\(state === 'page' \|\| state === 'failed'\) && <EditButton/);
  assert.match(bar, /\{real && <PhonePicture/);
  assert.match(bar, /id="profile-line" dir="auto"/);
});

test('a cut bio opens whole in a stacked panel, a bio that fits is no button', () => {
  const bio = read('app/profile/PhoneBio.tsx');
  assert.ok(STACK_IDS.includes('profile-bio'));
  assert.match(bio, /useStackedWindow\(root, 'profile-bio'\)/);
  assert.match(bio, /useSheetBack\(onClose, true, 'profile-bio'\)/);
  assert.match(bio, /e\.key !== 'Escape'/);
  assert.match(bio, /onClick=\{onClose\} className="absolute inset-0"/);
  assert.match(bio, /opener\.focus\(\{ preventScroll: true \}\)/);
  assert.match(bio, /line\.scrollWidth > line\.clientWidth/);
  assert.doesNotMatch(bio, /Socials|GroupLink|role="tab|line-clamp|truncate|zIndex|\bz-/);
  assert.match(bar, /\{bio && cut && <BioReader name=\{name\} bio=\{bio\} \/>\}/);
  assert.match(bar, /id="profile-line" dir="auto" className=\{BIO\}>\s*\{signPieces\(bio\)\}\s*<\/p>/);
});

test('the mobile preview draws the phone profile without tabs or socials', () => {
  const preview = read('shared-components/about/AboutPreview.tsx');
  const sample = read('app/profile/PhoneProfileSample.tsx');
  assert.doesNotMatch(preview, /PHONE_TAB|'socials'/);
  assert.match(preview, /<PhoneBarSample /);
  assert.match(sample, /<span aria-hidden className=\{cn\(ACTIONS, 'mr-2 w-\[44px\]'\)\}>\s*<FriendIconSample \/>/);
  assert.match(preview, /meta: withoutSocials\(doc\.meta\)/);
  for (const part of ['WORDS', 'NAME', 'BIO', 'ACTIONS', '<PhonePicture ']) assert.ok(sample.includes(part), part);
});

test('your picture stands at the end of the phone bar of every profile, and not in the editor', () => {
  assert.equal(bar.match(/<PhoneYou \/>/g)?.length, 1);
  assert.match(bar, /\{you && <PhoneYou \/>\}/);
  assert.equal(bar.match(/<Bar back=\{back\} you>/g)?.length, 1);
  assert.equal(bar.match(/<Bar back=\{back\}>/g)?.length, 1);
});
