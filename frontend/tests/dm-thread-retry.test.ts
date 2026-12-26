import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const atoms = read('infra/atoms/dm-atoms.ts');
const friend = read('shared-components/FriendChat.tsx');

test('a dm thread that fails to load is marked failed, and a new load clears it', () => {
  assert.ok(atoms.includes('failed?: boolean;'));
  const fetch = atoms.slice(atoms.indexOf('async function fetchThread'), atoms.indexOf('export async function loadOlderDm'));
  assert.ok(fetch.includes('if (!again && store.get(dmThreadsAtom)[name]?.failed) patchThread(name, { failed: false });'), 'a new load clears failed only when set');
  const fail = fetch.slice(fetch.indexOf('} catch (err) {'));
  assert.ok(fail.includes('lines: prev?.lines ?? []'), 'keeps the lines it had');
  assert.ok(fail.includes('failed: true'), 'marks the thread failed');
  assert.ok(fail.includes('if ((!load.again || load.latest) && (failed?.loaded || (failed?.lines.length && failed.drawn))) showDmNotice('), 'a failed thread that never loaded skips the notice');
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

test('the sign over a live message is there until the older ones are drawn, and not when a drawn chat loads again', () => {
  assert.ok(friend.includes('const waiting = !thread?.loaded && (lines.length === 0 || !thread?.drawn);'));
  assert.ok(read('shared-components/ChatSkeleton.tsx').includes('setTall((was) => Math.max(above ? was : 0, room.clientHeight))'), 'the sign over a live message never gets shorter');
});

test('a live message keeps its place when the older ones come', () => {
  assert.ok(friend.includes('{low && !waiting && lines.length > 0 && <div ref={spacer}'));
  assert.ok(friend.includes('pad.style.height = `${Math.ceil(tall) - tall}px`;'), 'to the whole pixel');
});

test('the row of older messages that did not load says so, and is as tall as a finger on a phone', () => {
  const row = friend.slice(friend.indexOf('const OLDER_ROW'), friend.indexOf('function MascotWords'));
  assert.ok(row.includes('max-md:min-h-11'));
  assert.ok(row.includes('older messages did not load'));
});

test('try again moves the focus on a press, and takes it back when it is drawn again', () => {
  const again = friend.slice(friend.indexOf('function TryAgain'), friend.indexOf('function ThreadFailed'));
  assert.ok(again.includes('useEffect(() => focus.returned(button.current), [focus]);'));
  assert.ok(again.includes('{...focus.hand}'));
  assert.ok(/focus\.pressed\(\);\s+void loadThread\(name\);/.test(again));
});

test('the chats hand over their lines, and the call panel counts as a cover', () => {
  assert.ok(friend.includes('dmsShown(() => log.current)'));
  assert.ok(read('shared-components/ChatPanel.tsx').includes('chatShown(name, () => linesRef.current)'));
  assert.ok(read('app/explore/VoicePip.tsx').includes('data-covers=""'));
});
