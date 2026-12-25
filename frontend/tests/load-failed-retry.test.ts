import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from);
  assert.ok(start >= 0, from);
  const end = text.indexOf(to, start + from.length);
  assert.ok(end > start, to);
  return text.slice(start, end);
};

test('a failed notifications load is remembered only for the current request', () => {
  const atoms = src('infra/atoms/notification-atoms.ts');
  assert.match(atoms, /export const notificationsFailedAtom = atom\(false\)/);
  const load = between(atoms, 'export function loadNotifications', 'export function forgetNotifications');
  assert.match(load, /store\.set\(notificationsFailedAtom, false\);\s*return asking/);
  const caught = between(load, '.catch(', '.finally(');
  assert.match(caught, /asking\?\.promise !== promise \|\| store\.get\(meAtom\) !== me\) return;\s*if \(asking\.again\) return askOnceMore\(\);\s*store\.set\(notificationsFailedAtom, true\)/);
  const forget = between(atoms, 'export function forgetNotifications', 'export function closeNotifications');
  assert.match(forget, /store\.set\(notificationsFailedAtom, false\)/);
});

test('the notifications panel offers a retry instead of endless skeletons', () => {
  const panel = src('shared-components/Notifications.tsx');
  const failed = between(panel, 'list === undefined && failed ?', ') : list === undefined ?');
  assert.match(failed, /id="notifications-failed"/);
  assert.match(failed, /could not load/);
  assert.match(failed, /<Button id="notifications-retry"[^>]*onClick=\{\(\) => void loadNotifications\(\)\}/);
  assert.ok(panel.indexOf('list === undefined && failed') < panel.indexOf('id="notifications-loading"'));
});

test('notification settings hide guessed values and retry on failure', () => {
  const tab = src('shared-components/user-modal/NotificationsTab.tsx');
  assert.match(tab, /const on = loaded && settings\[kind\]/);
  assert.match(tab, /!loaded && 'invisible'/);
  const failed = between(tab, '{!loaded && failed && (', '</div>\n          )}');
  assert.match(failed, /absolute inset-0/);
  assert.match(failed, /onClick=\{\(\) => void loadNotifications\(\)\}/);
});

test('a failed following load is remembered only for the current request', () => {
  const atoms = src('infra/atoms/follow-atoms.ts');
  assert.match(atoms, /export const followingFailedAtom = atom\(false\)/);
  const load = between(atoms, 'export function loadFollowing', 'export function forgetFollowing');
  assert.match(load, /store\.set\(followingFailedAtom, false\)/);
  const caught = between(load, '.catch(', '.finally(');
  assert.match(caught, /asking !== promise \|\| store\.get\(meAtom\) !== me\) return;\s*store\.set\(followingFailedAtom, true\)/);
  const forget = between(atoms, 'export function forgetFollowing', 'export function loadPeek');
  assert.match(forget, /store\.set\(followingFailedAtom, false\)/);
});

test('the sidebar and the new chat picker retry a failed following load', () => {
  const friends = src('shared-components/Friends.tsx');
  const failed = between(friends, 'all === undefined && followFailed ?', ') : loading ?');
  assert.match(failed, /id="friends-failed"/);
  assert.match(failed, /onClick=\{\(\) => void retryFollowing\(\)\}/);
  const chat = src('shared-components/FriendChat.tsx');
  assert.equal(chat.match(/following === undefined && failed \? \(\s*<PickFailed \/>/g)?.length, 1);
  const phone = src('shared-components/PhoneFriends.tsx');
  assert.match(phone, /id="friends-retry" size="sm" onClick=\{\(\) => void retryFollowing\(\)\}/);
  const list = src('shared-components/ChatList.tsx');
  assert.match(list, /id="friend-chat-pick-retry" size="sm" onClick=\{\(\) => void retryFollowing\(\)\}/);
  const pick = between(chat, 'function PickFailed', 'function Picker');
  assert.match(pick, /could not load/);
  assert.match(pick, /onClick=\{\(\) => void retryFollowing\(\)\}/);
});
