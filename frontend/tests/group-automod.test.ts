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
  for (const name of ['groupAutomod', 'putGroupAutomod', 'addBannedWord', 'setBannedWordWhole', 'removeBannedWord']) {
    assert.match(api, new RegExp(`\\b${name}: `), name);
  }
  assert.match(api, /\/automod\/words\/\$\{encodeURIComponent\(normalized\)\}/);
});

test('the section reuses the shared controls', () => {
  assert.match(section, /import \{ Switch \} from '@\/shared-components\/Switch'/);
  assert.match(section, /import \{ Stepper \} from '@\/shared-components\/Stepper'/);
  assert.match(section, /import \{ Segmented \} from '@\/shared-components\/Segmented'/);
  assert.match(section, /show=\{warnsWords\}/);
  assert.match(section, /n === 0 \? 'off'/);
});

test('a word row removes through a confirm, never in place', () => {
  assert.match(section, /<Tooltip content="remove">\s*<button[^>]*aria-label="remove"[^>]*onClick=\{\(\) => setRemoving\(item\)\}/);
  assert.match(section, /<ConfirmDialog\s+id="automod-remove-confirm"\s+title="remove this word\?"/);
  assert.match(section, /<Tooltip content="whole word only">/);
  assert.match(section, /placeholder="word"/);
  assert.match(section, /no banned words yet\./);
});

test('turning the filter off locks everything below the toggle', () => {
  const below = section.slice(section.indexOf('id="automod-settings"'), section.indexOf('{removing && ('));
  assert.match(section, /const on = settings\.enabled;/);
  assert.match(section, /<Switch id="automod-enabled" label="filter on" checked=\{on\}/);
  assert.ok(section.indexOf('id="automod-enabled"') < section.indexOf('id="automod-settings"'));
  assert.match(below, /aria-disabled=\{!on \|\| undefined\}/);
  assert.match(below, /transition-opacity duration-150', on \? 'opacity-100' : 'opacity-40'/);
  for (const id of [
    'automod-warns',
    'automod-window',
    'automod-length',
    'automod-ban',
    'automod-word',
    'automod-word-add',
    'automod-whole-',
    'automod-remove-',
    'automod-words-empty'
  ]) {
    assert.ok(below.includes(id), id);
  }
  assert.equal(below.match(/disabled=\{!on\}/g)?.length, 7);
  assert.match(below, /disabled=\{!on \|\| !draft\.trim\(\) \|\| adding\}/);
  assert.match(section, /!word \|\| adding \|\| !latest\.current\?\.enabled/);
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
