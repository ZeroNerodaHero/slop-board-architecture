import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  ATTACH_CLOSED,
  attachCount,
  attachEscape,
  attachOpen,
  attachPick,
  attachToggle,
  emoteRow,
  filterSections,
  fitPictures,
  imageState,
  rowMove,
  uploadPercent,
  voiceClock,
  voiceState
} from '../src/infra/attach-menu.ts';
import type { Emote, EmoteBadge, MineSection } from '../src/infra/emote-text.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const emote = (name: string, group: string): Emote => ({ id: `${group}-${name}`, name, group });
const BADGE: EmoteBadge = { name: 'slopcore', badge: 'SLP', color: '#ff5500', title: 'slop core' };
const SECTIONS: MineSection[] = [
  { group: 'slopcore', badge: BADGE, emotes: [emote('grin', 'slopcore'), emote('fire', 'slopcore'), emote('skull', 'slopcore')] },
  { group: 'lostincause', badge: null, emotes: [emote('salute', 'lostincause'), emote('firework', 'lostincause')] }
];

test('the + opens the menu, a row swaps to its view, esc goes back then closes', () => {
  const open = attachOpen(false);
  assert.deepEqual(open, { open: true, view: 'menu' });
  const image = attachPick('image');
  assert.deepEqual(image, { open: true, view: 'image' });
  const back = attachEscape(image);
  assert.deepEqual(back.nav, { open: true, view: 'menu' });
  assert.equal(back.focus, 'image', 'focus lands on the row it came from');
  const closed = attachEscape(back.nav);
  assert.deepEqual(closed.nav, ATTACH_CLOSED);
  assert.equal(closed.focus, 'trigger');
  assert.deepEqual(attachEscape(ATTACH_CLOSED), { nav: ATTACH_CLOSED, focus: null });
});

test('the + toggles, and reopens on the voice view while a recording is alive', () => {
  assert.deepEqual(attachToggle(ATTACH_CLOSED, false), { open: true, view: 'menu' });
  assert.deepEqual(attachToggle(ATTACH_CLOSED, true), { open: true, view: 'voice' });
  assert.deepEqual(attachToggle(attachPick('emotes'), false), ATTACH_CLOSED);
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
  assert.equal(imageState([]), 'empty');
  assert.equal(imageState(['ready', 'ready']), 'picked');
  assert.equal(imageState(['ready', 'uploading']), 'uploading');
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

test('the panel is flat: no strip above the composer, no shadow, ring, z-index or comments', () => {
  const menu = read('shared-components/AttachMenu.tsx');
  const views = read('shared-components/AttachViews.tsx');
  for (const src of [menu.replace(/<NoticeDialog[\s\S]*?\/>/g, ''), views]) {
    assert.doesNotMatch(src, /shadow|\bring-|\bz-\[|\bz-\d|\btitle=|rounded-(md|lg|none|full|\[\d)/);
    assert.doesNotMatch(src, /^\s*\/\/|\{\/\*|^\s*\/\*/m);
  }
  assert.match(menu, /data-attach-view=\{view\}/);
  assert.match(menu, /useStackedWindow\(pop, 'attach', shown\)/);
  assert.match(menu, /motion-safe:animate-attach-in/);
  assert.match(views, /data-attach-state=\{state\}/);
  assert.match(views, /<Remove\s+label="remove image"/);
  assert.match(views, /<Tooltip content="remove">/);
  assert.match(views, /<SearchInput\b/);
  assert.match(views, /useEmoteSections\(group\)/);
  assert.match(views, /aria-busy=\{loading \|\| undefined\}/);
  assert.match(views, /<Bone\b/);
  assert.match(views, /id=\{`\$\{id\}-attach-row`\} data-attach-row=""/);
  assert.match(views, /data-attach-tile=""/);
  assert.doesNotMatch(views, /grid-cols|flex-wrap|gridMove/);
  assert.equal((views.match(/<AttachRow\b/g) ?? []).length, 3, 'image, voice and emotes share one row');
  assert.doesNotMatch(menu, /'h-\[272px\] w-80 max-md:h-\[300px\]',/);
  assert.doesNotMatch(views, /useAttachEmotes|useMyEmotes\b|emoteSections\(/);
  for (const path of ['shared-components/ChatPanel.tsx', 'shared-components/FriendChat.tsx']) {
    const src = read(path);
    assert.doesNotMatch(src, /PendingThumb|PendingVoiceChip|PendingVideo|VoiceBar|picture-preview/);
    assert.match(src, /error=\{attachError\}/);
  }
});
