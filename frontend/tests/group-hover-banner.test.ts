import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { groupImage, heardBanner } from '../src/infra/group-image.ts';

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

test('no banner means no image, not generated art', () => {
  assert.equal(groupImage('club-0042', 'banner', heardBanner(new Map(), { name: 'club-0042' })), null);
  assert.equal(groupImage('club-0042', 'banner', null), null);
  const badge = src('shared-components/Badge.tsx');
  assert.doesNotMatch(badge, /BuryWall|bury-wall/);
  assert.match(badge, /groupBannersAtom/);
  assert.match(badge, /id="group-badge-band"[^>]*h-\[104px\] w-full border-b border-primaryStroke[^>]*style=\{\{ backgroundColor: band \}\}/);
});

test('the banner map hears every place a group shows up', () => {
  const atoms = src('infra/atoms/groups-atoms.ts');
  const banners = atoms.slice(atoms.indexOf('export const groupBannersAtom'));
  const body = banners.slice(0, banners.indexOf('});') + 3);
  for (const from of ['groupsAtom', 'publicServersAtom', 'myServersAtom', 'roomAtom']) assert.match(body, new RegExp(`get\\(${from}\\)`));
});
