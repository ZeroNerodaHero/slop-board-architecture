import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { bannerless, groupImage, heardBanner } from '../src/infra/group-image.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

const listed = JSON.parse('{"name":"club-0042","badge":"CLB","color":"#ff0000","icon":7,"banner":1700000000,"mine":true}') as {
  name: string;
  banner?: number | null;
};

test('a group from the groups list shows its own banner on the card', () => {
  const version = heardBanner(new Map(), listed);
  assert.equal(version, 1700000000);
  assert.equal(groupImage(listed.name, 'banner', version), '/api/groups/club-0042/banner?v=1700000000');
});

test('a banner heard elsewhere replaces the one the badge carried', () => {
  assert.equal(heardBanner(new Map([['club-0042', 1800000000]]), listed), 1800000000);
  assert.equal(heardBanner(new Map([['club-0042', null]]), listed), null);
  assert.equal(heardBanner(new Map([['other', 5]]), listed), 1700000000);
});

test('no banner means no image, and the card draws the default one', () => {
  assert.equal(groupImage('club-0042', 'banner', heardBanner(new Map(), { name: 'club-0042' })), null);
  assert.equal(groupImage('club-0042', 'banner', null), null);
  const badge = src('shared-components/Badge.tsx');
  assert.match(badge, /groupBannersAtom/);
  assert.match(badge, /id="group-badge-band"[^>]*h-\[104px\] w-full border-b border-primaryStroke[^>]*style=\{\{ backgroundColor: band \}\}/);
  assert.match(badge, /\{plain && <BuryWall color=\{group\.color\} seed=\{group\.name\} className="block h-full w-full" \/>\}/);
});

test('the default banner waits until it is known that the group has none', () => {
  assert.equal(bannerless(null, {}, false), true);
  assert.equal(bannerless(undefined, { members: 5 }, true), true);
  assert.equal(bannerless(undefined, { members: 5 }, false), false);
  assert.equal(bannerless(undefined, {}, true), false);
  assert.equal(bannerless(1700000000, { members: 5 }, true), false);
});

test('the banner map hears every place a group shows up', () => {
  const atoms = src('infra/atoms/groups-atoms.ts');
  const banners = atoms.slice(atoms.indexOf('export const groupBannersAtom'));
  const body = banners.slice(0, banners.indexOf('});') + 3);
  for (const from of ['groupsAtom', 'publicServersAtom', 'myServersAtom', 'roomAtom']) assert.match(body, new RegExp(`get\\(${from}\\)`));
});
