import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  ATTACH_CLOSED,
  attachBack,
  attachCount,
  attachPick,
  attachToggle,
  emoteRow,
  filterSections,
  fitPictures,
  rowMove,
  uploadPercent,
  voiceClock,
  voiceState
} from '../src/infra/attach-menu.ts';
import { nearestTo } from '../src/infra/media-row.ts';
import type { Emote, EmoteBadge, MineSection } from '../src/infra/emote-text.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const emote = (name: string, group: string): Emote => ({ id: `${group}-${name}`, name, group });
const BADGE: EmoteBadge = { name: 'slopcore', badge: 'SLP', color: '#ff5500', title: 'slop core' };
const SECTIONS: MineSection[] = [
  { group: 'slopcore', badge: BADGE, emotes: [emote('grin', 'slopcore'), emote('fire', 'slopcore'), emote('skull', 'slopcore')] },
  { group: 'lostincause', badge: null, emotes: [emote('salute', 'lostincause'), emote('firework', 'lostincause')] }
];

test('the + opens the menu, a row swaps to its view, esc goes back then closes', () => {
  const open = attachToggle(ATTACH_CLOSED);
  assert.deepEqual(open, { open: true, view: 'menu' });
  assert.deepEqual(attachToggle(open), ATTACH_CLOSED);
  const emotes = attachPick('emotes');
  const back = attachBack(emotes);
  assert.deepEqual(back.nav, { open: true, view: 'menu' });
  assert.equal(back.focus, 'emotes', 'focus lands on the row it came from');
  const closed = attachBack(back.nav);
  assert.deepEqual(closed.nav, ATTACH_CLOSED);
  assert.equal(closed.focus, 'trigger');
  assert.deepEqual(attachBack(ATTACH_CLOSED), { nav: ATTACH_CLOSED, focus: null });
});

test('after the picked things there is one + tile, and the + beside the field keeps the rest', () => {
  const views = read('shared-components/AttachViews.tsx');
  const add = views.slice(views.indexOf('export function AttachAdd('), views.indexOf('export function AttachPanel('));
  assert.equal((add.match(/<button\b/g) ?? []).length, 1);
  assert.match(add, /<Tooltip content="add file">/);
  assert.match(add, /aria-label="add file"/);
  assert.match(add, /onClick=\{\(\) => images\.input\.current\?\.click\(\)\}/);
  assert.doesNotMatch(views, /onEmotes|extras|add more|record voice message/);
  const menu = read('shared-components/AttachMenu.tsx');
  const press = menu.slice(menu.indexOf('const next = attachToggle(nav)') - 80, menu.indexOf('const next = attachToggle(nav)'));
  assert.doesNotMatch(press, /picked|input/, 'the + opens its menu with something picked too');
  assert.match(menu, /if \(voice && !voice\.pending && phase === 'idle'\)/, 'one voice message at a time');
  assert.match(menu, /if \(composer && signedIn\) rows\.push\(\{ key: 'emotes'/);
});

test('a tile dragged over a wrapped panel lands on the nearest place', () => {
  const places = [0, 1, 2, 3, 4].map((n) => ({ x: 40 + (n % 3) * 88, y: 40 + Math.floor(n / 3) * 88 }));
  assert.equal(nearestTo(places, 40, 40), 0);
  assert.equal(nearestTo(places, 50, 120), 3);
  assert.equal(nearestTo(places, 400, 60), 2);
  assert.equal(nearestTo(places, 400, 400), 4);
});

test('the row moves left, right, home and end, and stays inside its ends', () => {
  assert.equal(rowMove(5, 0, 'ArrowRight'), 1);
  assert.equal(rowMove(5, 4, 'ArrowRight'), 4);
  assert.equal(rowMove(5, 2, 'ArrowLeft'), 1);
  assert.equal(rowMove(5, 0, 'ArrowLeft'), 0);
  assert.equal(rowMove(5, 3, 'Home'), 0);
  assert.equal(rowMove(5, 1, 'End'), 4);
  assert.equal(rowMove(5, 9, 'ArrowLeft'), 3);
  assert.equal(rowMove(5, 2, 'ArrowDown'), 2);
  assert.equal(rowMove(0, 3, 'End'), 0);
});

test('the emote row puts a group mark before each group and numbers emotes straight through', () => {
  const row = emoteRow(SECTIONS);
  assert.deepEqual(
    row.map((item) => (item.kind === 'group' ? `#${item.section.group}` : `${item.index}:${item.emote.name}`)),
    ['#slopcore', '0:grin', '1:fire', '2:skull', '#lostincause', '3:salute', '4:firework']
  );
  assert.deepEqual(emoteRow([]), []);
});

test('emote search filters by name, drops empty groups and ignores colons and case', () => {
  assert.deepEqual(
    filterSections(SECTIONS, '').map((s) => s.emotes.length),
    [3, 2]
  );
  const fire = filterSections(SECTIONS, ' FIRE ');
  assert.deepEqual(
    fire.map((s) => s.emotes.map((e) => e.name)),
    [['fire'], ['firework']]
  );
  assert.deepEqual(
    filterSections(SECTIONS, ':skull:').map((s) => s.group),
    ['slopcore']
  );
  assert.deepEqual(filterSections(SECTIONS, 'nothing'), []);
});

test('emote sections keep their badge and the api order, and empty groups drop out', () => {
  const sections: MineSection[] = [{ group: 'empty', badge: null, emotes: [] }, ...SECTIONS];
  assert.deepEqual(
    filterSections(sections, '').map((s) => s.group),
    ['slopcore', 'lostincause']
  );
  assert.equal(filterSections(SECTIONS, 'fire')[0]?.badge?.color, '#ff5500');
});

test('the voice clock reads m:ss against the max and never runs past it', () => {
  assert.deepEqual(voiceClock(0), { now: '0:00', max: '/ 2:00' });
  assert.deepEqual(voiceClock(7_400), { now: '0:07', max: '/ 2:00' });
  assert.deepEqual(voiceClock(65_000), { now: '1:05', max: '/ 2:00' });
  assert.deepEqual(voiceClock(500_000), { now: '2:00', max: '/ 2:00' });
  assert.deepEqual(voiceClock(5_000, 60_000), { now: '0:05', max: '/ 1:00' });
});

test('view states follow what is pending', () => {
  assert.equal(voiceState('idle', null), 'idle');
  assert.equal(voiceState('recording', null), 'recording');
  assert.equal(voiceState('stopped', null), 'recorded');
  assert.equal(voiceState('idle', 'uploading'), 'uploading');
  assert.equal(voiceState('idle', 'error'), 'failed');
});

test('counts, percents and the picture cap', () => {
  assert.equal(attachCount({ pictures: 2, video: true, voice: false }), 3);
  assert.equal(attachCount({ pictures: 0, video: false, voice: false }), 0);
  assert.equal(uploadPercent(0.641), 64);
  assert.equal(uploadPercent(undefined), 0);
  assert.equal(uploadPercent(3), 100);
  assert.deepEqual(fitPictures(8, 4, 10), { take: 2, over: true });
  assert.deepEqual(fitPictures(0, 3, 10), { take: 3, over: false });
  assert.deepEqual(fitPictures(10, 1, 10), { take: 0, over: true });
});

test('the panel is flat: no top row, no shadow, ring, z-index or comments', () => {
  const menu = read('shared-components/AttachMenu.tsx');
  const views = read('shared-components/AttachViews.tsx');
  for (const src of [menu.replace(/<NoticeDialog[\s\S]*?\/>/g, ''), views]) {
    assert.doesNotMatch(src, /shadow|\bring-|\bz-\[|\bz-\d|\btitle=|rounded-(md|lg|none|full|\[\d)/);
    assert.doesNotMatch(src, /^\s*\/\/|\{\/\*|^\s*\/\*/m);
  }
  assert.match(menu, /data-attach-view=\{view\}/);
  assert.match(menu, /useStackedWindow\(pop, 'attach', shown\)/);
  assert.match(menu, /motion-safe:animate-attach-in/);
  const panel = views.slice(views.indexOf('export function AttachPanel('), views.indexOf('function SendIcon('));
  assert.doesNotMatch(panel, /AttachHeader|ATTACH_TITLES|data-attach-back/, 'the picked things have no top row');
  assert.match(panel, /role="group"\s+aria-label="attached"/);
  assert.match(panel, /flex flex-wrap/);
  assert.match(views, /<Remove\s+label="remove image"/);
  assert.match(views, /<Tooltip content="remove">/);
  assert.match(views, /<SearchInput\b/);
  assert.match(views, /useEmoteSections\(group\)/);
  assert.match(views, /aria-busy=\{loading \|\| undefined\}/);
  assert.match(views, /<Bone\b/);
  assert.match(views, /id=\{`\$\{id\}-attach-row`\} data-attach-row=""/);
  assert.match(views, /data-attach-tile=""/);
  assert.doesNotMatch(views, /grid-cols|gridMove/);
  assert.equal((views.match(/<AttachRow\b/g) ?? []).length, 1, 'only the emotes sit in the sideways row');
  assert.doesNotMatch(menu, /'h-\[272px\] w-80 max-md:h-\[300px\]',/);
  assert.doesNotMatch(views, /useAttachEmotes|useMyEmotes\b|emoteSections\(/);
  for (const path of ['shared-components/ChatPanel.tsx', 'shared-components/FriendChat.tsx']) {
    const src = read(path);
    assert.doesNotMatch(src, /PendingThumb|PendingVoiceChip|PendingVideo|VoiceBar|picture-preview/);
    assert.match(src, /error=\{attachError\}/);
    assert.match(src, /<AttachPanel\b/);
  }
});
