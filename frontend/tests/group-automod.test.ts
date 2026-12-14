import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const section = src('app/explore/AutomodSection.tsx');
const room = src('app/explore/ServerRoom.tsx');
const api = src('infra/api.ts');

test('the filter is a mod tab for anyone who kicks or bans', () => {
  assert.match(room, /type ManageTab = [^;]*'automod'/);
  assert.match(
    room,
    /id: 'automod',\s*label: 'filter',\s*group: 'mod',\s*icon: <RiRobot2Line aria-hidden size=\{18\} \/>,\s*shown: \(room\) => room\.perms\.kick \|\| room\.perms\.ban/
  );
  assert.ok(room.indexOf("id: 'automod'") > room.indexOf("id: 'bans'"));
  assert.match(room, /\{tab === 'automod' && <AutomodSection server=\{server\} \/>\}/);
});

test('the api speaks the automod routes', () => {
  for (const name of ['groupAutomod', 'putGroupAutomod', 'bannedWords', 'addBannedWord', 'removeBannedWord']) {
    assert.match(api, new RegExp(`\\b${name}: `), name);
  }
  assert.match(api, /\/automod\/words\/\$\{encodeURIComponent\(normalized\)\}/);
  assert.match(api, /addBannedWord: \(group: string, word: string\) =>/);
  assert.match(
    api,
    /bannedWords: \(group: string, ask: PageAsk = \{\}\) =>\s*request<WordsPage>\('GET', `\/api\/groups\/\$\{encodeURIComponent\(group\)\}\/automod\/words\$\{pageQuery\(ask\)\}`/
  );
});

test('the part-match mode is gone', () => {
  assert.doesNotMatch(api, /whole_word|setBannedWordWhole/);
  assert.doesNotMatch(section, /whole_word|setWhole|whole word only|automod-whole-/);
  assert.doesNotMatch(section, /<Switch\s+id=\{`automod-whole/);
});

test('the section reuses the shared controls', () => {
  assert.match(section, /import \{ Switch \} from '@\/shared-components\/Switch'/);
  assert.match(section, /import \{ Stepper \} from '@\/shared-components\/Stepper'/);
  assert.match(section, /import \{ Segmented \} from '@\/shared-components\/Segmented'/);
  assert.match(section, /show=\{warnsWords\}/);
  assert.match(section, /n === 0 \? 'off'/);
});

test('a word chip removes through a confirm, never in place', () => {
  assert.match(section, /<Tooltip content="remove">\s*<button[^>]*aria-label=\{`remove \$\{item\.word\}`\}\s*onClick=\{\(\) => setRemoving\(item\)\}/);
  assert.match(section, /if \(e\.key !== 'Delete' && e\.key !== 'Backspace'\) return;\s*e\.preventDefault\(\);\s*setRemoving\(item\);/);
  assert.match(section, /<ConfirmDialog\s+id="automod-remove-confirm"\s+title="remove this word\?"/);
  assert.match(section, /placeholder="word"/);
  assert.match(section, /text: 'no banned words'/);
  assert.match(section, /<RiChatOffLine aria-hidden size=\{22\} \/>/);
});

test('one field searches and adds', () => {
  assert.match(
    section,
    /<Button\s+id="automod-word-add"[\s\S]*?className="w-\[136px\] shrink-0 gap-1\.5"\s*>\s*<RiAddLine aria-hidden size=\{16\}[^>]*\/>\s*<span className="min-w-0 truncate">\{label\}<\/span>/
  );
  assert.match(section, /<Tooltip content=\{label\}>/);
  assert.match(section, /const label = addLabel\(term, noMatches\);/);
  assert.match(section, /const duplicate = settled && twin !== undefined && \(words\.items \?\? \[\]\)\.some\(\(w\) => w\.normalized === twin\);/);
  assert.match(section, /words\.put\(\(list\) => withFirst\(list, made, wordKey\)\);\s*setDraft\(''\);/);
  assert.match(section, /onKeyDown=\{clearOnEscape\(draft, \(\) => setDraft\(''\)\)\}/);
  assert.match(section, /useSlashFocus\(\(\) => field\.current\);/);
  assert.match(section, /count=\{words\.count === null \? '—' : `\$\{words\.count\}\/\$\{WORD_CAP\}`\}/);
});

test('a bold match and an age sit in every chip', () => {
  assert.match(section, /<Marked text=\{item\.word\} at=\{item\.match\} on=\{searched\} \/>/);
  assert.match(section, /<span className="shrink-0 text-xs tabular-nums text-textTertiary">\{ageWords\(item\.created_at, now\)\}<\/span>/);
  assert.match(
    section,
    /const CHIP = 'inline-flex h-7 max-w-full items-center gap-1\.5 rounded-control border border-primaryStroke bg-backgroundSecondary pl-2\.5 text-\[13px\] font-medium'/
  );
  assert.match(section, /h-\[26px\] w-\[26px\] shrink-0 items-center justify-center rounded-r-control border-l border-primaryStroke text-textTertiary/);
});

test('a word already on the list opens a modal, never an inline line', () => {
  assert.match(section, /if \(statusOf\(err\) === 409\) setAlready\(word\);/);
  assert.match(section, /<NoticeDialog\s+id="automod-already-dialog"\s+title="already on the list"\s+message=\{`“\$\{already\}”`\}\s+icon=\{<RiFileCopyLine/);
});

test('turning the filter off locks everything below the toggle', () => {
  const below = section.slice(section.indexOf('id="automod-settings"'), section.indexOf('{removing && ('));
  assert.match(section, /const on = settings\.enabled;/);
  assert.match(section, /<Switch id="automod-enabled" label="filter on" checked=\{on\}/);
  assert.ok(section.indexOf('id="automod-enabled"') < section.indexOf('id="automod-settings"'));
  assert.match(below, /aria-disabled=\{!on \|\| undefined\}/);
  assert.match(below, /transition-opacity duration-150', on \? 'opacity-100' : 'opacity-40'/);
  for (const id of ['automod-warns', 'automod-window', 'automod-length', 'automod-ban', 'automod-word', 'automod-word-add', 'automod-remove-', 'automod-words']) {
    assert.ok(below.includes(id), id);
  }
  assert.equal(below.match(/disabled=\{!on\}/g)?.length, 6);
  assert.match(below, /disabled=\{!on \|\| !term \|\| adding \|\| duplicate\}/);
  assert.match(section, /!word \|\| adding \|\| duplicate \|\| !latest\.current\?\.enabled/);
  assert.doesNotMatch(section, /(?<!enabled:)\bhover:border-decrease|(?<!enabled:|motion-reduce:)\bactive:scale/);
});

test('the shared controls grow a not-allowed cursor only when disabled', () => {
  const sw = src('shared-components/Switch.tsx');
  const seg = src('shared-components/Segmented.tsx');
  const step = src('shared-components/Stepper.tsx');
  assert.match(sw, /disabled:cursor-not-allowed disabled:opacity-40/);
  assert.match(seg, /disabled && 'cursor-not-allowed'/);
  assert.match(step, /disabled && 'cursor-not-allowed active:scale-100'/);
  assert.match(step, /disabled=\{disabled \|\| !canLess\(value, min\)\}/);
});

test('errors open a modal and nothing says saved', () => {
  assert.match(section, /<TextNotice id="automod-error-dialog" text=\{error\}/);
  assert.doesNotMatch(section, /<(button|span|li)[^>]*\btitle=|saved|shadow|<select/);
  assert.doesNotMatch(section, /\/\/|\/\*/);
});
