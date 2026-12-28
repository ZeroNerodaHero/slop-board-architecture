import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { asksWithBans, openTab } from '../src/app/explore/group-privacy.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const tabs = (...ids: string[]) => ids.map((id) => ({ id }));

test('asks stand with the bans in a public group only', () => {
  assert.equal(asksWithBans({ public: true }), true);
  assert.equal(asksWithBans({}), true);
  assert.equal(asksWithBans({ public: false }), false);
  assert.equal(asksWithBans({ public: true, shield: {} }), false);
  assert.equal(asksWithBans({ public: true, adult: true }), false);
});

test('the requests tab opens the bans tab where there is none', () => {
  assert.equal(openTab('requests', tabs('about', 'requests', 'bans')), 'requests');
  assert.equal(openTab('requests', tabs('about', 'timeouts', 'bans')), 'bans');
  assert.equal(openTab('bans', tabs('about', 'requests', 'bans')), 'bans');
});

test('a tab that is gone opens the first one, and no tabs open nothing', () => {
  assert.equal(openTab('requests', tabs('about', 'timeouts')), 'about');
  assert.equal(openTab('roles', tabs('about', 'bans')), 'about');
  assert.equal(openTab(null, tabs('members', 'bans')), 'members');
  assert.equal(openTab('requests', []), null);
});

test('a failed load never says there are no requests', () => {
  const asks = src('shared-components/shield/JoinRequests.tsx');
  const failed = asks.indexOf('if (failed)');
  assert.ok(failed > 0 && failed < asks.indexOf("text: 'no requests'"));
  assert.match(asks, /if \(list === null\) return null;/);
  assert.match(asks, /if \(!list\?\.length && !failed\) return null;/);
});
