import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

test('group errors open a notice instead of an inline line', () => {
  assert.match(['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n'), /<TextNotice id="group-action-error" text=\{actionError\}/);
  assert.match(['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n'), /<TextNotice id=\{`\$\{id\}-status`\} text=\{status\}/);
  assert.match(src('app/explore/ExplorePage.tsx'), /<TextNotice id="groups-join-error" text=\{joinError\}/);
  assert.match(src('app/join/JoinPage.tsx'), /<TextNotice id="join-error-dialog" text=\{joinError\}/);
  assert.match(src('app/explore/EmotesSection.tsx'), /<TextNotice id="emote-error-dialog"/);
  assert.match(src('shared-components/GroupMod.tsx'), /<TextNotice id="member-info-roles-error" text=\{roleError\}/);
});

test('the channel caps are a disabled add with a tooltip, one wording on the page and in the settings', () => {
  const places = ['app/explore/ServerRoom.tsx', 'app/explore/VoicePanel.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src);
  const s = places.join('\n');
  assert.doesNotMatch(s, /text channels is the cap|channels max\.|channels at most/);
  assert.equal(s.match(/\? TEXT_FULL : null/g)?.length, 2);
  assert.equal(s.match(/\? VOICE_FULL : null/g)?.length, 2);
  assert.equal(src('infra/api.ts').match(/channels max\. delete one first\./g)?.length, 2);
});

test('a channel name fault is a red border and an icon, not a line', () => {
  const s = ['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n');
  assert.doesNotMatch(s, /<p id="channel-name-fault"/);
  assert.match(s, /<span id="channel-name-fault" className="sr-only">/);
});

test('the voice join card adds no lines after it renders', () => {
  const s = src('app/explore/VoiceRoom.tsx');
  assert.doesNotMatch(s, /voice-room-error/);
  assert.doesNotMatch(s, /joining moves you here/);
  assert.match(s, /<div className="relative shrink-0">\s*<p\s+id="voice-room-video-error"[^>]*className="pointer-events-none absolute/);
});
