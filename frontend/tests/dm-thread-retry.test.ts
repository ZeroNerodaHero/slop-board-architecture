import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const atoms = read('infra/atoms/dm-atoms.ts');
const friend = read('shared-components/FriendChat.tsx');

test('a dm thread that fails to load is marked failed, and a new load clears it', () => {
  assert.ok(atoms.includes('failed?: boolean;'));
  const fetch = atoms.slice(atoms.indexOf('async function fetchThread'), atoms.indexOf('export async function loadOlderDm'));
  assert.ok(fetch.includes('if (store.get(dmThreadsAtom)[name]?.failed) patchThread(name, { failed: false });'), 'a new load clears failed only when set');
  const fail = fetch.slice(fetch.indexOf('} catch (err) {'));
  assert.ok(fail.includes('lines: prev?.lines ?? []'), 'keeps the lines it had');
  assert.ok(fail.includes('failed: true'), 'marks the thread failed');
  assert.ok(fail.includes('if (failed?.loaded || (failed?.lines.length && failed.drawn)) showDmNotice('), 'a failed thread that never loaded skips the notice');
});

test('a failed dm thread offers a retry instead of a skeleton forever', () => {
  assert.ok(friend.includes('{waiting && !thread?.failed && <ChatSkeleton'));
  assert.ok(friend.includes('{waiting && thread?.failed && (lines.length === 0 ? <ThreadFailed name={name} focus={retryFocus} /> : <OlderFailed name={name} focus={retryFocus} />)}'));
  const failed = friend.slice(friend.indexOf('function TryAgain'), friend.indexOf('function MascotWords'));
  assert.ok(failed.includes('could not load'));
  assert.ok(failed.includes('try again'));
  assert.ok(failed.includes('void loadThread(name);'));
  assert.ok(!failed.includes('busy'));
});

test('a dm search hit jumps to the line and flashes it', () => {
  const hits = friend.slice(friend.indexOf('<SearchHit'), friend.indexOf('</SearchResults>'));
  assert.ok(hits.includes('void jumpTo(line.id);'));
  assert.ok(!hits.includes('openDmLine'));
});
