import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

await import('./alias.ts');

const { roomAtom, roleColorsAtom, sameRoleColors } = await import('../src/infra/atoms/room-atoms.ts');
const { store } = await import('../src/infra/store.ts');

const src = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');

const PERMS = { appearance: false, roles: false, channels: true, kick: true, ban: true };
const MODS = { id: 'r1', name: 'mods', color: '#e06c75', perms: PERMS };
const ROOM = {
  name: 'busy',
  badge: 'bsy',
  color: '#f2cc60',
  about: '',
  members: 2,
  mine: true,
  owner: false,
  icon: null,
  banner: null,
  perms: PERMS,
  roles: [MODS],
  roster: [
    { name: 'ann', owner: false, roles: [MODS] },
    { name: 'bob', owner: false, roles: [] }
  ],
  voice: { talk: [] }
};

test('role colours keep their identity when the room changes but no colour does', () => {
  store.set(roomAtom, ROOM as never);
  const first = store.get(roleColorsAtom);
  assert.ok(first.colors.get('ann'));
  store.set(roomAtom, { ...ROOM, voice: { talk: [{ name: 'bob' }] } } as never);
  assert.equal(store.get(roleColorsAtom), first);
  store.set(roomAtom, { ...ROOM, roster: [...ROOM.roster, { name: 'cat', owner: false, roles: [] }] } as never);
  assert.equal(store.get(roleColorsAtom), first);
  store.set(roomAtom, { ...ROOM, roster: [ROOM.roster[0]!, { name: 'bob', owner: false, roles: [MODS] }] } as never);
  const next = store.get(roleColorsAtom);
  assert.notEqual(next, first);
  assert.equal(next.colors.get('bob'), first.colors.get('ann'));
  store.set(roomAtom, null);
});

test('same role colours compares server and every name', () => {
  const a = { server: 'x', colors: new Map([['ann', '#fff']]) };
  assert.ok(sameRoleColors(a, { server: 'x', colors: new Map([['ann', '#fff']]) }));
  assert.ok(!sameRoleColors(a, { server: 'y', colors: new Map([['ann', '#fff']]) }));
  assert.ok(!sameRoleColors(a, { server: 'x', colors: new Map([['ann', '#000']]) }));
  assert.ok(!sameRoleColors(a, { server: 'x', colors: new Map([['bob', '#fff']]) }));
});

test('the group page hands chat rows stable line hooks', () => {
  const room = src('app/explore/ServerRoom.tsx');
  const panel = room.slice(room.indexOf('<ChatPanel'), room.indexOf('className=', room.indexOf('embedMod=', room.indexOf('<ChatPanel'))));
  for (const prop of ['lineMark', 'lineActions', 'lineMenu', 'embedMod']) assert.match(panel, new RegExp(`${prop}=\\{lineHooks\\.${prop}\\}`));
  assert.match(room, /function useLineHooks\([\s\S]*?useMemo\([\s\S]*?useMemo\(/);
});

test('the chat log skips renders when only the composer changes', () => {
  assert.match(src('shared-components/ChatPanel.tsx'), /const ChatLog = memo\(function ChatLog\(/);
});
