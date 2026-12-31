import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const section = src('app/explore/AutomodSection.tsx');
const room = ['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n');
const api = src('infra/api.ts');

test('the filter is a mod tab for anyone who kicks or bans', () => {
  assert.match(room, /type ManageTab = [^;]*'automod'/);
  assert.match(
    room,
    /id: 'automod',\s*label: 'filter',\s*group: 'mod',\s*icon: RiRobot2Line,\s*shown: \(room\) => room\.perms\.kick \|\| room\.perms\.ban/
  );
  assert.ok(room.indexOf("id: 'automod'") > room.indexOf("id: 'bans'"));
  assert.match(room, /\{tab === 'automod' && <AutomodSection server=\{server\} run=\{run\} \/>\}/);
});

test('the api speaks the automod routes', () => {
  for (const name of ['groupAutomod', 'saveGroupAutomod', 'bannedWords', 'addBannedWord', 'removeBannedWord']) {
    assert.match(api, new RegExp(`\\b${name}: `), name);
  }
  assert.match(api, /\/automod\/words\/\$\{encodeURIComponent\(normalized\)\}/);
  assert.match(api, /addBannedWord: \(group: string, word: string, turn\?: SaveTurn\) =>/);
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
  assert.match(section, /const duplicate = settled && listedTwin\(words\.items \?\? \[\], words\.last, dropped\?\.page === words\.last \? dropped\.key : null\);/);
  assert.match(section, /setDropped\(\{ page: words\.last, key: item\.normalized \}\);/);
  assert.match(api, /q_normalized\?: string;\s*exact\?: boolean;/);
  assert.match(section, /words\.putFull\(\(list\) => withFirst\(list, made, wordKey\)\);\s*setDraft\(''\);/);
  assert.match(section, /onKeyDown=\{clearOnEscape\(draft, \(\) => setDraft\(''\)\)\}/);
  assert.match(section, /useSlashFocus\(\(\) => field\.current\);/);
  assert.match(section, /count=\{words\.count === null \? '—' : `\$\{words\.count\}\/\$\{WORD_CAP\}`\}/);
});

test('the add button is a fixed plus and add, as tall as the field', () => {
  const button = section.slice(section.indexOf('<Button\n'), section.indexOf('</Button>') + '</Button>'.length);
  assert.match(button, /id="automod-word-add"/);
  assert.match(button, /variant="outline"/);
  assert.match(button, /className="h-7 w-20 shrink-0 gap-1\.5 py-0 max-md:h-11 slim:h-10"/);
  assert.match(button, />\s*<RiAddLine aria-hidden size=\{16\} className="shrink-0" \/>\s*add\s*<\/Button>/);
  assert.doesNotMatch(button, /\{term\}|\{draft\}|\{label\}|truncate|active:|scale/);
  assert.doesNotMatch(section, /addLabel|<Tooltip content=\{label\}>/);
  assert.doesNotMatch(src('app/explore/mod-lists.ts'), /addLabel/);
  const lists = src('app/explore/ModLists.tsx');
  assert.match(lists, /export const MOD_FIELD =\s*'flex h-7 [^']*max-md:h-11 slim:h-10'/);
  assert.match(src('shared-components/Button.tsx'), /active:scale-\[0\.97\]/);
});

test('after an add the field clears onto the full list, never a skeleton', () => {
  assert.match(section, /const phase = listPhase\(words\.items, words\.failed\);/);
  assert.match(section, /loading=\{phase === 'loading'\}/);
  assert.match(section, /kind="chips"\s+loading=\{phase === 'loading'\}\s+plain/);
  assert.match(section, /phase === 'failed'\s*\? \{ icon: <RiErrorWarningLine/);
  assert.doesNotMatch(section, /words\.put\(\(list\) => withFirst/);
});

test('a duplicate or a full list opens a modal instead of adding', () => {
  const add = section.slice(section.indexOf('function add()'), section.indexOf('async function remove('));
  assert.match(add, /if \(!word \|\| sending\.current === word \|\| !settings\?\.enabled\) return;/);
  assert.match(add, /if \(duplicate\) \{\s*setAlready\(word\);\s*return;\s*\}/);
  assert.match(add, /if \(words\.count !== null && words\.count >= WORD_CAP\) \{\s*setFull\(true\);\s*return;\s*\}/);
  assert.ok(add.indexOf('setFull(true)') < add.indexOf('api.addBannedWord'));
  assert.match(add, /else if \(statusOf\(err\) === 400 && messageOf\(err\)\.endsWith\('words at most'\)\) setFull\(true\);/);
  assert.match(
    section,
    /<NoticeDialog\s+id="automod-full-dialog"\s+title="word list is full"\s+message=\{`\$\{WORD_CAP\} words max, remove one first`\}\s+icon=\{RiErrorWarningLine\}/
  );
});

test('a chip is the word and its remove x, with no age', () => {
  assert.match(section, /<Marked text=\{item\.word\} at=\{item\.match\} on=\{searched\} \/>/);
  assert.doesNotMatch(section, /ageWords|created_at|useClock/);
  assert.match(
    section,
    /const CHIP = 'inline-flex h-7 max-w-full items-center gap-1\.5 rounded-control border border-primaryStroke bg-backgroundSecondary pl-2\.5 text-\[13px\] font-medium'/
  );
  assert.match(section, /h-\[26px\] w-\[26px\] shrink-0 items-center justify-center rounded-r-control border-l border-primaryStroke text-textTertiary/);
});

test('a word already on the list opens a modal, never an inline line', () => {
  assert.match(section, /const listed = statusOf\(err\) === 409 && !leftUnwritten\(err\) && !isWriterChanged\(err instanceof ApiError && err\.data\);[^]*if \(listed\) setAlready\(word\);/);
  assert.match(section, /<NoticeDialog\s+id="automod-already-dialog"\s+title="already on the list"\s+message=\{`“\$\{already\}”`\}\s+icon=\{RiFileCopyLine\}/);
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
  assert.equal(below.match(/disabled=\{!on\}/g)?.length, 3);
  assert.equal(below.match(/disabled=\{!escalates\}/g)?.length, 4);
  assert.match(below, /disabled=\{!on \|\| !term \|\| adding === term\}/);
  assert.match(section, /!word \|\| sending\.current === word \|\| !settings\?\.enabled/);
  assert.doesNotMatch(section, /(?<!enabled:)\bhover:border-decrease|(?<!enabled:|motion-reduce:)\bactive:scale/);
});

test('the shared controls grow a not-allowed cursor only when disabled', () => {
  const sw = src('shared-components/Switch.tsx');
  const seg = src('shared-components/Segmented.tsx');
  const step = src('shared-components/Stepper.tsx');
  assert.match(sw, /disabled:cursor-not-allowed',\s*!grouped && 'disabled:opacity-40'/);
  assert.match(seg, /disabled && 'cursor-not-allowed'/);
  assert.match(step, /disabled && 'cursor-not-allowed active:scale-100'/);
  assert.match(step, /disabled=\{disabled \|\| !canLess\(value, min\)\}/);
});

test('a disabled filter greys out evenly, with no second dim on the controls', () => {
  const group = src('shared-components/group-disabled.tsx');
  const below = section.slice(section.indexOf('id="automod-settings"'), section.indexOf('{removing && ('));
  assert.match(group, /const GroupDisabled = createContext\(false\);/);
  assert.match(group, /export const useGroupDisabled = \(\) => useContext\(GroupDisabled\);/);
  assert.match(below, /data-group-disabled=\{!on \|\| undefined\}/);
  assert.match(below, /^[^]*?>\s*<DisabledGroup off=\{!on\}>/);
  assert.ok(below.lastIndexOf('</DisabledGroup>') > below.indexOf('</ListBox>'));
  for (const id of ['automod-mode', 'automod-warns', 'automod-length', 'automod-word"', 'automod-word-add', 'automod-remove-']) {
    const at = below.indexOf(id);
    assert.ok(at > below.indexOf('<DisabledGroup') && at < below.lastIndexOf('</DisabledGroup>'), id);
  }
  assert.ok(section.indexOf('id="automod-enabled"') < section.indexOf('<DisabledGroup'));

  const parts = {
    'shared-components/Switch.tsx': [/!grouped && 'disabled:opacity-40'/],
    'shared-components/Segmented.tsx': [/disabled && !grouped && 'opacity-50'/],
    'shared-components/Stepper.tsx': [/cn\(STEP, !grouped && 'disabled:opacity-40'/],
    'shared-components/Button.tsx': [/dim && DIM\[size\]/, /buttonClassName\(variant, className, size, !grouped\)/],
    'app/explore/ModLists.tsx': [/cn\(MOD_INPUT, grouped && 'disabled:opacity-100'\)/]
  };
  for (const [path, needs] of Object.entries(parts)) {
    const code = src(path);
    assert.match(code, /const grouped = useGroupDisabled\(\);/, path);
    for (const need of needs) assert.match(code, need, path);
    const bare = code.replace(/'disabled:opacity-\d+'|'opacity-50'/g, '');
    assert.doesNotMatch(bare, /disabled:opacity-|opacity-50/, path);
    assert.doesNotMatch(code, /disabled:text-|disabled && 'text-/, path);
  }
  const button = src('shared-components/Button.tsx');
  assert.match(button, /const DIM: Record<ButtonSize, string> = \{\s*md: 'disabled:opacity-40',\s*sm: 'disabled:opacity-50'\s*\};/);
  assert.match(button, /size: ButtonSize = 'md', dim = true\): string/);
  assert.match(src('shared-components/Segmented.tsx'), /on \? 'text-textPrimary' : cn\('text-textSecondary', !disabled && 'hover:text-textPrimary'\)/);
  assert.match(src('app/explore/ModLists.tsx'), /text-sm text-textPrimary outline-none placeholder:text-textTertiary/);
});

test('errors open a modal and nothing says saved', () => {
  assert.match(section, /<TextNotice id="automod-error-dialog" text=\{error\}/);
  assert.doesNotMatch(section, /<(button|span|li)[^>]*\btitle=|saved|shadow|<select/);
  assert.doesNotMatch(section, /\/\/|\/\*/);
});

test('the filter censors or blocks, and censor locks the warn steps in place', () => {
  assert.match(api, /export type AutomodMode = 'censor' \| 'block';/);
  assert.match(api, /export interface GroupAutomodSettings \{\s*enabled: boolean;\s*mode: AutomodMode;/);
  assert.match(section, /\{ value: 'censor', label: 'censor' \},\s*\{ value: 'block', label: 'block' \}/);
  assert.match(section, /<Segmented\s+id="automod-mode"\s+label="filter mode"\s+options=\{MODES\}\s+value=\{settings\.mode\}\s+onChange=\{\(mode\) => change\(\{ mode \}\)\}/);
  assert.match(section, /const escalates = on && !censoring;/);
  assert.match(section, /<DisabledGroup off=\{!escalates\}>/);
  for (const id of ['automod-warns', 'automod-window', 'automod-length', 'automod-ban']) {
    assert.match(section, new RegExp(`id="${id}"[\\s\\S]*?disabled=\\{!escalates\\}`), id);
  }
  assert.doesNotMatch(section, /\{censoring && </, 'nothing is added or removed when the mode flips');
  assert.doesNotMatch(section, /<select\b/);
});

test('a censored echo still matches the line that was sent', async () => {
  const { censoredAs } = await import('../src/infra/chat-wire.ts');
  assert.ok(censoredAs('hello', 'hello'));
  assert.ok(censoredAs('hello nigger bye', 'hello n*gg*r bye'));
  assert.ok(censoredAs('N1GG3R', 'N*GG*R'));
  assert.ok(censoredAs('nïggér', 'n*gg*r'));
  assert.ok(censoredAs('ok brb', 'ok b*b'));
  assert.ok(!censoredAs('hello', 'hellp'));
  assert.ok(!censoredAs('hello', 'hell'));
  assert.ok(!censoredAs('hi', 'hi there'));
});

test('the ack carries the censored text to the pending line', () => {
  const atoms = src('infra/atoms/chat-atoms.ts');
  const wire = src('infra/rt/wire.ts');
  assert.match(wire, /type: 'ack';\s*rid: string;\s*id\?: string;\s*text\?: string;/);
  assert.match(atoms, /this\.onAck\(key, answer\.id, typeof answer\.text === 'string' \? answer\.text : null, answer\.again === true\)/);
  assert.match(atoms, /if \(censored !== null\) this\.censorPending\(at, censored\);/);
  assert.match(atoms, /saidAs\(p, msg\)/);
  assert.match(src('infra/chat-said.ts'), /censoredAs\(sent\.text, tokensAsTyped\(line\.text \?\? ''\)\)/);
});
