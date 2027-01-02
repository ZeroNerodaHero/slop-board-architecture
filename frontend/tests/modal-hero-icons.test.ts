import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

const notice = src('shared-components/NoticeDialog.tsx');
const table = notice.slice(notice.indexOf('const NOTICE_ICONS'), notice.indexOf('export function noticeIcon'));
const rules = [...table.matchAll(/\[\/(.+?)\/, (Ri\w+)\]/g)].map(([, words, icon]) => [new RegExp(words), icon] as const);
const pick = (title: string, message?: string) => {
  const text = `${title}: ${message ?? ''}`.toLowerCase();
  return rules.find(([words]) => words.test(text))?.[1];
};

test('a notice picks its hero icon from its words', () => {
  assert.equal(rules.length, 4);
  assert.equal(pick('not allowed', 'the browser blocked the mic'), 'RiMicOffLine');
  assert.equal(pick('not found', 'no mic is plugged in'), 'RiMicOffLine');
  assert.equal(pick('not allowed', 'the browser blocked the camera'), 'RiCameraOffLine');
  assert.equal(pick('camera blocked'), 'RiCameraOffLine');
  assert.equal(pick('not saved', 'too many requests'), 'RiErrorWarningLine');
  assert.equal(pick('human check did not load', 'reload, or allow challenges.cloudflare.com'), 'RiErrorWarningLine');
  assert.equal(pick('6 presets at most'), undefined);
  assert.equal(pick('pick a name first'), undefined);
});

test('the icon of a notice with more failures follows the first of them', () => {
  assert.equal(pick('not kicked', 'not allowed'), 'RiErrorWarningLine');
  for (const later of ['worse', 'camera', 'mic']) assert.equal(pick('cat not kicked', `not allowed; add filter word ${later}: no answer`), 'RiErrorWarningLine', later);
  assert.equal(pick('role blue not given to bob', 'not allowed; add filter word mic: no answer'), 'RiErrorWarningLine');
  assert.equal(pick('camera not allowed', 'allow it in the browser'), 'RiCameraOffLine');
});

test('a press nobody can know the end of has the warning mark, whatever its name holds', () => {
  const sources = ['group-presses', 'room-atoms', 'chat-atoms', 'groups-atoms', 'shield-group-atoms'].map((file) => src(`infra/atoms/${file}.ts`)).join('\n');
  const tries = [...sources.matchAll(/\btries: (.+?)(?:\.trim\(\))?,(?=\n| send)/g)].flatMap(([, words = '']) => [...words.matchAll(/['`]([a-z][^'`]*)/g)].map(([, one = '']) => one));
  assert.ok(tries.length > 40, String(tries.length));
  for (const one of tries) assert.equal(pick(`${/^(time out|\S+)/.exec(one)?.[0]} mic`, 'no answer'), 'RiErrorWarningLine', one);
  for (const title of ['ask to join', 'ask to join and kick pal1', 'join group', 'leave group', 'leave group and not muted', 'leave group and kick pal1', '3 changes', 'lift timeout pal1', 'extend timeout pal1', 'kick fo3 and not banned', 'not kicked and ban pal1', 'delete role mods:\u00a0day', 'upload emote wave', 'upload emote mic']) assert.equal(pick(title, 'no answer'), 'RiErrorWarningLine', title);
});

test('a notice with no known words keeps the small title icon instead of a wrong hero', () => {
  assert.match(notice, /const hero = icon \?\? noticeIcon\(title, message\);/);
  assert.match(notice, /icon=\{hero \? undefined : <RiErrorWarningLine aria-hidden size=\{20\} \/>\}/);
  assert.match(notice, /heroIcon=\{hero\}/);
});

test('the confirm dialog owns one big centered hero icon above the text', () => {
  const dialog = src('shared-components/ConfirmDialog.tsx');
  assert.match(dialog, /heroIcon\?: RemixiconComponentType;/);
  assert.match(dialog, /className="flex flex-col items-center gap-3 self-center max-md:min-h-56 max-md:self-stretch"/);
  assert.match(dialog, /heroDanger \? 'text-decrease' : 'text-textSecondary'/);
  assert.match(dialog, /<HeroIcon aria-hidden className="size-11 max-md:size-24" \/>\s*<\/span>\s*\{said\}/);
  assert.doesNotMatch(dialog, /shadow|ring-|z-\d|zIndex|\btitle="/);
});

test('text only confirms pass a hero icon instead of a title icon', () => {
  const cases: [string, RegExp][] = [
    ['app/explore/ServerRoom.tsx', /id="room-leave-confirm"[\s\S]{0,80}heroIcon=\{RiLogoutBoxRLine\}\s*heroDanger=\{lastMember\}/],
    ['app/explore/EmotesSection.tsx', /heroIcon=\{RiDeleteBinLine\}\s*heroDanger/],
    ['shared-components/shield/PasskeyUnsupported.tsx', /heroIcon=\{RiKey2Line\}/],
    ['shared-components/user-modal/GroupsTab.tsx', /heroIcon=\{RiLogoutBoxRLine\}\s*heroDanger=\{group\.members <= 1\}/]
  ];
  for (const [file, re] of cases) assert.match(src(file), re, file);
  assert.doesNotMatch(src('shared-components/shield/PasskeyUnsupported.tsx'), /\bicon=/);
  assert.doesNotMatch(src('shared-components/shield/ShieldSettingsSection.tsx'), /\bicon=\{<Ri/);
});
