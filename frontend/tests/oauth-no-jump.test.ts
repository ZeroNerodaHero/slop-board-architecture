import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src/shared-components');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('the sign in dialog reserves room for provider buttons', () => {
  const oauth = src('OAuthButtons.tsx');
  assert.match(oauth, /export const PROVIDER_GUESS = 4/);
  assert.match(oauth, /function OAuthPlaceholder[\s\S]*?aria-hidden className="invisible[\s\S]*?grid grid-cols-2 gap-2[\s\S]*?className=\{ROW\}[\s\S]*?<Or \/>/);
  assert.match(oauth, /if \(providers === undefined\) return <OAuthPlaceholder \/>;/);
  assert.match(src('UserPanel.tsx'), /if \(me !== undefined\) \{\s*void loadOAuthProviders\(\);/);
});

test('linked logins hold their size while loading or failed', () => {
  const sec = src('user-modal/SecurityTab.tsx');
  assert.match(sec, /if \(providers === undefined\) return <LinkedLoginsSkeleton \/>;/);
  assert.match(sec, /function LinkedLoginsSkeleton[\s\S]*?PROVIDER_GUESS[\s\S]*?<Bone className=\{SLOT_BONE\} \/>/);
  assert.match(
    sec,
    /\) : !linked \? \(\s*failed \? \(\s*<span aria-hidden className=\{SLOT_BONE\} \/>[\s\S]*?<Bone className=\{SLOT_BONE\} \/>[\s\S]*?\) : providers\.includes\(p\) \?/
  );
  assert.match(sec, /\{failed && !linked && \(\s*<div id="sec-linked-failed" className="absolute inset-0[\s\S]*?could not load[\s\S]*?id="sec-linked-retry"/);
  assert.equal(sec.match(/try again/g)?.length, 1);
});

test('get verified waits invisibly and the profile links never wrap', () => {
  const prof = src('user-modal/ProfileTab.tsx');
  assert.match(prof, /oauthProviders\?\.length !== 0 &&[\s\S]*?oauthProviders === undefined && 'invisible'[\s\S]*?id="profile-get-verified"/);
  assert.match(prof, /id="profile-your-page"[^>]*gap-1\.5 whitespace-nowrap/);
  assert.match(prof, /id="profile-about-me"[\s\S]*?gap-1\.5 whitespace-nowrap/);
});
