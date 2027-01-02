import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  clockShape,
  clockWords,
  dayWords,
  joined,
  listedTwin,
  listPhase,
  markedParts,
  reshelved,
  secondsLeft,
  tickets,
  withFirst
} from '../src/app/explore/mod-lists.ts';

const root = join(import.meta.dirname, '../src');
const src = (path: string) => readFileSync(join(root, path), 'utf8');
const lists = src('app/explore/ModLists.tsx');
const room = ['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n');
const api = src('infra/api.ts');
const atoms = src('infra/atoms/room-atoms.ts');
const section = (name: string) => room.slice(room.indexOf(`function ${name}(`), room.indexOf('\n}\n', room.indexOf(`function ${name}(`)));
const timeouts = section('TimeoutsSection');
const bans = section('BansSection');

test('a ban day reads like dec 13', () => {
  const now = new Date(2026, 11, 14, 9).getTime();
  assert.equal(dayWords(new Date(2026, 11, 13, 22).getTime() / 1000, now), 'dec 13');
  assert.equal(dayWords(new Date(2026, 10, 30, 1).getTime() / 1000, now), 'nov 30');
  assert.equal(dayWords(new Date(2025, 0, 2).getTime() / 1000, now), 'jan 2 2025');
});

test('a countdown is a clock that never changes width while it ticks', () => {
  assert.equal(clockWords(522), '8:42');
  assert.equal(clockWords(41), '0:41');
  assert.equal(clockWords(3138), '52:18');
  assert.equal(clockWords(7080), '1:58:00');
  assert.equal(clockShape(522), '0:00');
  assert.equal(clockShape(3138), '00:00');
  assert.equal(clockShape(7080), '0:00:00');
  assert.equal(clockShape(36000), '00:00:00');
  for (const [a, b] of [[600, 3599], [60, 599], [3600, 35999]]) assert.equal(clockShape(a), clockShape(b));
  assert.equal(secondsLeft(1000, 999_500), 1);
  assert.equal(secondsLeft(1000, 2_000_000), 0);
});

test('an exact twin by normalized form blocks the add', () => {
  const copium = [{ normalized: 'copium' }, { normalized: 'copiums' }];
  assert.equal(listedTwin(copium, { q_normalized: 'copium', exact: true }, null), true);
  assert.equal(listedTwin(copium, { q_normalized: 'copium' }, null), true);
  assert.equal(listedTwin([{ normalized: 'copiums' }], { q_normalized: 'copium', exact: true }, null), true);
  assert.equal(listedTwin([{ normalized: 'copiums' }], { q_normalized: 'copium', exact: true }, 'copium'), false);
  assert.equal(listedTwin([{ normalized: 'copiums' }], { q_normalized: 'copium', exact: false }, null), false);
  assert.equal(listedTwin(copium, { q_normalized: 'cope', exact: false }, null), false);
  assert.equal(listedTwin(copium, null, null), false);
  assert.equal(listedTwin(copium, {}, null), false);
});

test('the server match offsets cut the original word by characters', () => {
  assert.deepEqual(markedParts('discord.gg', [3, 5]), ['dis', 'co', 'rd.gg']);
  assert.deepEqual(markedParts('c.o.p.e', [0, 3]), ['', 'c.o', '.p.e']);
  assert.deepEqual(markedParts('ｃｏｐｉｕｍ', [2, 4]), ['ｃｏ', 'ｐｉ', 'ｕｍ']);
  assert.deepEqual(markedParts('😀copium', [1, 3]), ['😀', 'co', 'pium']);
  assert.deepEqual(markedParts('copium', undefined), ['copium', '', '']);
  assert.deepEqual(markedParts('cope', [2, 99]), ['co', 'pe', '']);
});

test('local edits prepend once and pages append without repeats', () => {
  const key = (s: { k: string }) => s.k;
  assert.deepEqual(withFirst([{ k: 'a' }, { k: 'b' }], { k: 'b' }, key), [{ k: 'b' }, { k: 'a' }]);
  assert.deepEqual(withFirst([{ k: 'a' }], { k: 'c' }, key), [{ k: 'c' }, { k: 'a' }]);
  assert.deepEqual(joined([{ k: 'c' }, { k: 'a' }], [{ k: 'a' }, { k: 'z' }], key), [{ k: 'c' }, { k: 'a' }, { k: 'z' }]);
});

test('a list only reads as loading before its first page lands', () => {
  assert.equal(listPhase(null, false), 'loading');
  assert.equal(listPhase(null, true), 'failed');
  assert.equal(listPhase([], false), 'empty');
  assert.equal(listPhase([], true), 'empty');
  assert.equal(listPhase([{ k: 'a' }], true), 'list');
});

test('adding while a search is typed shows the full list with the new word first', () => {
  const key = (s: { k: string }) => s.k;
  const page = { items: [{ k: 'cope' }, { k: 'seethe' }], next_cursor: 'c1', total: 41 };
  const full = { items: page.items, last: page, next: page.next_cursor, total: page.total };
  const searched = { items: [] as { k: string }[], asked: 'uwu' };
  assert.equal(listPhase(searched.items, false), 'empty');
  const shown = reshelved(full, (list) => withFirst(list, { k: 'uwu' }, key));
  assert.deepEqual(shown.items.map(key), ['uwu', 'cope', 'seethe']);
  assert.equal(shown.total, 42);
  assert.equal(shown.next, 'c1');
  assert.equal(shown.last, page);
  assert.equal(listPhase(shown.items, false), 'list');
  assert.deepEqual(full.items.map(key), ['cope', 'seethe']);
});

test('a remove during a search keeps the full list and count in step', () => {
  const key = (s: { k: string }) => s.k;
  const full = { items: [{ k: 'cope' }, { k: 'seethe' }], last: null, next: null, total: 2 };
  const gone = reshelved(full, (list) => list.filter((w) => key(w) !== 'cope'), -1);
  assert.deepEqual(gone.items.map(key), ['seethe']);
  assert.equal(gone.total, 1);
  assert.equal(reshelved({ ...full, total: 0 }, (list) => list.slice(1), -1).total, 0);
});

test('a search answer that started before the add can not land after it', () => {
  const t = tickets();
  const search = t.take();
  assert.equal(t.live(search), true);
  t.drop();
  assert.equal(t.live(search), false);
  const refetch = t.take();
  assert.equal(t.live(refetch), true);
  assert.equal(t.live(search), false);
  const newer = t.take();
  assert.equal(t.live(refetch), false);
  assert.equal(t.live(newer), true);
});

test('the paged hook guards every answer with a ticket and adds onto the full list', () => {
  assert.match(lists, /const mine = ticket\.take\(\);/);
  assert.match(lists, /if \(ctl\.signal\.aborted \|\| !ticket\.live\(mine\)\) return;/);
  assert.match(lists, /if \(!q\) whole\.current = \{ items: page\.items, last: page, next: page\.next_cursor, total: page\.total \};/);
  const putFull = lists.slice(lists.indexOf('const putFull = useCallback('), lists.indexOf('const holds = useCallback('));
  assert.match(putFull, /ticket\.drop\(\);/);
  assert.match(putFull, /keep\(after\.items\);\s*setLast\(after\.last\);\s*setAsked\(''\);/);
  assert.doesNotMatch(putFull, /setItems\(null\)/);
  assert.doesNotMatch(lists, /setItems\(null\)/);
});

test('a plain list box draws no ghosts when empty and pins the note to the top', () => {
  const box = lists.slice(lists.indexOf('export function ListBox('));
  const plain = box.slice(box.indexOf('empty && plain ?'), box.indexOf(') : empty ? ('));
  assert.match(
    plain,
    /<EmptyNote id=\{`\$\{id\}-empty`\} empty=\{empty\} query=\{query\} className="flex h-40 flex-col items-center justify-center gap-2 px-4 text-center" \/>/
  );
  assert.doesNotMatch(plain, /GhostLayer|absolute/);
  assert.ok(box.indexOf('empty && plain ?') < box.indexOf('<GhostLayer kind={kind} faded />'));
  assert.match(lists, /plain = false,/);
});

test('the api pages the three lists', () => {
  for (const name of ['bannedWords', 'groupTimeouts', 'groupBans']) assert.match(api, new RegExp(`${name}: \\([a-z]+: string, ask: PageAsk = \\{\\}\\) =>`), name);
  assert.match(api, /export interface Page<T> \{\s*items: T\[\];\s*next_cursor: string \| null;\s*total: number;\s*\}/);
  assert.match(api, /if \(cursor\) params\.set\('cursor', cursor\);/);
  assert.match(api, /ban_count\?: number \| null;/);
  assert.doesNotMatch(api, /bans\?: GroupBan\[\]/);
});

test('the room no longer carries the ban list', () => {
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
  for (const f of files) assert.doesNotMatch(src(f), /room\.bans\b/, f);
  assert.match(atoms, /tellModLists\(\{ what: 'banned', who: change\.who, reason: change\.reason \}\)/);
  assert.match(atoms, /tellModLists\(\{ what: 'unbanned', who: change\.who \}\)/);
  assert.match(atoms, /tellModLists\(\{ what: 'timeout', who: change\.who, until: change\.until \}\);\s*store\.set\(timeoutsTickAtom/);
});

test('the list box is a fixed size with a header, a scroller and a sentinel', () => {
  assert.match(lists, /className="flex h-\[352px\] flex-col overflow-hidden rounded-card border border-primaryStroke max-md:h-\[60dvh\]"/);
  assert.match(lists, /className="flex items-center justify-between border-b border-primaryStroke px-2\.5 py-2"/);
  assert.match(lists, /className="rounded-control bg-backgroundTertiary px-\[7px\] py-0\.5 text-xs font-semibold tabular-nums text-textSecondary"/);
  assert.match(lists, /className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain"/);
  assert.match(lists, /\{ root, rootMargin: '200px' \}/);
  assert.match(lists, /<div ref=\{sentinel\} aria-hidden className="h-px" \/>/);
  assert.match(lists, /\{more && \(kind === 'chips' \? <GhostChips n=\{6\} \/> : <GhostCards n=\{2\} \/>\)\}/);
});

test('empty and loading reuse one ghost layer', () => {
  assert.match(lists, /className=\{cn\('pointer-events-none absolute inset-0 overflow-hidden', faded && 'opacity-70'\)\}/);
  assert.match(lists, /bg-\[radial-gradient\(ellipse_at_center,rgb\(var\(--background\)\)_12%,rgb\(var\(--background\)\/0\)_48%\)\]/);
  assert.match(lists, /className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center"/);
  assert.match(lists, /className="flex h-11 w-11 items-center justify-center rounded-card border border-primaryStroke bg-background text-textSecondary"/);
  assert.match(lists, /\{query && <span className="max-w-full truncate text-\[13px\] text-textTertiary">“\{query\}”<\/span>\}/);
  assert.match(lists, /<GhostLayer kind=\{kind\} faded=\{false\} \/>/);
  assert.match(timeouts, /text: 'nobody is timed out'/);
  assert.match(timeouts, /<RiTimerLine aria-hidden size=\{22\} \/>/);
  assert.match(bans, /text: 'nobody is banned'/);
  assert.match(bans, /<RiForbidLine aria-hidden size=\{22\} \/>/);
  for (const s of [timeouts, bans]) assert.match(s, /text: 'no matches'/);
});

test('search is debounced, abortable and keyset paged', () => {
  assert.match(lists, /export const SEARCH_DELAY_MS|SEARCH_DELAY_MS/);
  assert.match(src('app/explore/mod-lists.ts'), /export const SEARCH_DELAY_MS = 250;/);
  assert.match(lists, /const ctl = new AbortController\(\);/);
  assert.match(lists, /loader\s*\.current\(\{ q, limit: PAGE_SIZE, signal: ctl\.signal \}\)/);
  assert.match(lists, /loader\s*\.current\(\{ q: asked, cursor: next, limit: PAGE_SIZE, signal: ctl\.signal \}\)/);
  assert.match(timeouts, /usePaged<GroupTimeout, Page<GroupTimeout>>\(readTimeouts, q, timeoutKey, `\$\{server\}:\$\{tick\}`\)/);
  assert.match(timeouts, /function readTimeouts\(ask: PageAsk\)[^\n]+\n\s*return readAsLong\(\(page\) => api\.groupTimeouts\(server, page\), ask, list, timeoutKey\);/);
});

test('cards hold a face, a name, one muted line and a boxed action', () => {
  assert.match(lists, /className="flex h-14 min-w-0 items-center gap-2\.5 rounded-card border border-primaryStroke bg-background px-2\.5"/);
  assert.match(lists, /<Face name=\{name\} version=\{avatar\} className="h-8 w-8 shrink-0" \/>/);
  assert.match(lists, /<div className="truncate text-xs text-textTertiary">\{line\}<\/div>/);
  assert.match(lists, /const CARD_GRID = 'grid grid-cols-2 content-start gap-2 p-2\.5 max-sm:grid-cols-1';/);
  assert.match(lists, /export const CARD_ACTION = '!h-6 !px-2 !py-0 text-xs max-md:!min-h-0 slim:!h-9 slim:!px-2\.5 slim:text-sm';/);
  assert.match(timeouts, /<span className="inline-grid tabular-nums text-decrease">\s*<span aria-hidden className="invisible col-start-1 row-start-1">\s*\{clockShape\(secs\)\} left\s*<\/span>\s*<span className="col-start-1 row-start-1">\{clockWords\(secs\)\} left<\/span>/);
  assert.doesNotMatch(timeouts + lists, /min-w-\[\d+ch\]/);
  assert.match(
    lists,
    /<div className=\{cn\('truncate text-sm font-semibold', head && 'slim:overflow-visible'\)\}>\s*\{head \? head\(<span className="block truncate">\{marked\}<\/span>\) : marked\}\s*<\/div>/
  );
  assert.doesNotMatch(room.match(/const NAME_MENU =\s*'([^']*)'/)?.[1] ?? 'truncate', /truncate|overflow-hidden|(^|[ :])relative/);
  assert.match(timeouts, /\{!item\.member && ' · left group'\}/);
  assert.match(bans, /line=\{`\$\{item\.reason \|\| 'no reason'\} · \$\{dayWords\(item\.banned_at, now\)\}`\}/);
});

test('every action is a labelled button with a tooltip', () => {
  assert.match(timeouts, /<Tooltip content="lift">\s*<Button[^>]*?aria-label=\{`lift \$\{item\.name\}`\}/);
  assert.match(timeouts, /head=\{\s*item\.member && more\.length > 0\s*\? \(marked\) => \(\s*<Tooltip content="extend">\s*<HoverMenu label=\{`extend \$\{item\.name\}`\} items=\{more\} onPick=\{\(add\) => extend\(item, add\)\} className=\{NAME_MENU\}>\s*\{marked\}/);
  assert.doesNotMatch(timeouts, />\s*extend\s*<\/HoverMenu>/);
  assert.match(bans, /<Tooltip content="unban">\s*<Button[^>]*?aria-label=\{`unban \$\{item\.name\}`\}/);
  assert.match(bans, /<Button id="ban-submit" type="submit" size="sm" variant="danger" disabled=\{!who \|\| listed \|\| banning === who\} className="w-16 shrink-0 slim:ml-auto">/);
  assert.match(bans, /<ConfirmDialog\s+id="unban-confirm"/);
  assert.match(bans, /onKeyDown=\{opensOnDelete\(\(\) => setUnbanning\(item\)\)\}/);
});

test('errors open a modal and the lists keep the house rules', () => {
  assert.match(timeouts, /<TextNotice id="timeouts-error-dialog"/);
  assert.match(bans, /<TextNotice id="bans-error-dialog"/);
  assert.doesNotMatch(bans + timeouts, /run\(/);
  for (const s of [lists, timeouts, bans, src('app/explore/mod-lists.ts')]) {
    assert.doesNotMatch(s, /<(button|span|li|div|input|Button)\b[^>]*\btitle=|\bshadow\b|shadow-|\bring-|<select|\bz-\[?\d/);
    assert.doesNotMatch(s, /^\s*\/\/|\/\*/m);
  }
  assert.match(bans, /placeholder="username"/);
  assert.match(bans, /placeholder="reason"/);
});
