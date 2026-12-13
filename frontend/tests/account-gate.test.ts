import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src/shared-components');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('logged out settings tabs share one centered account gate', () => {
  const gate = src('user-modal/AccountGate.tsx');
  assert.match(gate, /id="account-gate"[^>]*items-center justify-center/);
  assert.match(gate, /size=\{48\}/);
  assert.match(gate, /to access \{tab\}, make an account/);
  assert.match(gate, /variant="primary"[\s\S]*?log in or sign up/);
  assert.doesNotMatch(gate, /title=|shadow|ring-/);
  assert.match(src('UserModal.tsx'), /has-\[#account-gate\]:flex/);
});

test('the old logged out bodies are gone', () => {
  assert.doesNotMatch(src('user-modal/StatsTab.tsx'), /stats are kept for accounts only|create account/);
  assert.doesNotMatch(src('user-modal/GroupsTab.tsx'), /log in to join/);
  assert.doesNotMatch(src('user-modal/SecurityTab.tsx'), /function LoggedOut|sec-open-auth/);
  assert.doesNotMatch(src('user-modal/NotificationsTab.tsx'), /log in for notifications/);
});
