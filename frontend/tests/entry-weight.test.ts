import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the confirm dialog does not pull the about editor tools into every page', () => {
  assert.doesNotMatch(source('shared-components/ConfirmDialog.tsx'), /about\/BlockTools/);
});

test('the mood art rides with the dm window, not every chat box', () => {
  assert.doesNotMatch(source('shared-components/AttachMenu.tsx'), /import \{ MoodGrid \}/);
  assert.match(source('shared-components/FriendChat.tsx'), /import \{ MoodGrid \} from '@\/shared-components\/MoodGrid'/);
});

test('the update dialog loads once a native update is found, before install', () => {
  const banner = source('shared-components/UpdateBanner.tsx');
  assert.doesNotMatch(banner, /import \{ UpdateDialog \}/);
  assert.match(banner, /const loadUpdateDialog = \(\) => import\('@\/shared-components\/UpdateDialog'\)/);
  assert.match(banner, /lazyPart\(\(\) => loadUpdateDialog\(\)/);
  assert.match(banner, /if \(native\) loadUpdateDialog\(\)/);
});

test('a group page loads its manage tabs only when the dialog opens', () => {
  const room = source('app/explore/ServerRoom.tsx');
  assert.doesNotMatch(room, /from '@\/app\/explore\/ManageSections'/);
  assert.match(room, /import\('@\/app\/explore\/ManageSections'\)/);
  assert.match(room, /<Suspense fallback=\{<ManageBodySkeleton \/>\}>/);
  for (const heavy of ['RolesSection', 'ChannelsSection', 'EmotesSection', 'AutomodSection', 'BansSection']) assert.doesNotMatch(room, new RegExp(`\\b${heavy}\\b`), heavy);
});

test('reading someone about page does not load the about editor', () => {
  const about = source('shared-components/About.tsx');
  assert.doesNotMatch(about, /import \{ AboutEditor \}/);
  assert.match(source('shared-components/about/editor-part.ts'), /const loadEditor = \(\) => import\('@\/shared-components\/about\/AboutEditor'\)/);
  assert.match(about, /<Suspense fallback=\{<EditorLoading /);
});

test('a friend added on any page does not pull the site search into every page', () => {
  assert.doesNotMatch(source('infra/atoms/follow-atoms.ts'), /infra\/site-search'/);
  assert.match(source('infra/atoms/follow-atoms.ts'), /import \{ markFoundPerson \} from '@\/infra\/found-marks'/);
  assert.doesNotMatch(source('infra/found-marks.ts'), /import (?!type )[^;]*infra\/site-search'/);
});
