import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src/shared-components/user-modal');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('groups that fail to load say so in the list box with a retry', () => {
  const file = src('GroupsTab.tsx');
  const failed = file.match(/id="group-list-failed"[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.match(failed, /absolute inset-0/);
  assert.match(failed, /could not load/);
  assert.match(failed, /id="group-reload"[^>]*disabled=\{retrying\}/);
  assert.match(file, /async function retry\(\) \{\s*clearGroupsStatus\(\);/);
});

test('the mic meter is always there and never mounts late', () => {
  const file = src('VoiceTab.tsx');
  assert.doesNotMatch(file, /held && </);
  assert.doesNotMatch(file, /InputMeter/);
  assert.equal(file.match(/<LevelMeter\b/g)?.length, 1);
  assert.match(file, /read=\{held \? readVoiceMicLevel : silent\}/);
});

test('the voice activity slider has a visible label', () => {
  assert.match(src('VoiceTab.tsx'), /<span className="text-sm font-semibold text-textSecondary">sensitivity<\/span>/);
});

test('failed groups hide the loading bones and show one notice', () => {
  const file = src('GroupsTab.tsx');
  assert.match(file, /loaded === false \? \(\s*<div aria-hidden className=\{GRID\}>/);
  assert.match(file, /<Status id="group-status" text=\{loaded === false && mine\.length === 0 \? '' : status\} quiet \/>/);
});

test('a failed refresh never shows the failed box over a list', () => {
  assert.match(src('GroupsTab.tsx'), /\{loaded !== true && mine\.length === 0 && \(/);
});

test('the push to talk key slot is there in both modes', () => {
  const slot = src('VoiceTab.tsx').match(/\{modeOffered\('ptt', VOICE_NO_KEYS\) && \(\s*<div id="voice-mode-slot"[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.match(slot, /\{mode === 'ptt' && \(/);
});

test('sound notes are 8 words or fewer', () => {
  for (const [, text] of src('SoundsSection.tsx').matchAll(/setNote\([`']([^`']+)[`']\)/g)) {
    assert.ok(text.split(/\s+/).length <= 8, text);
  }
});
