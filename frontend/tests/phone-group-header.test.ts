import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../src/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const room = read('app/explore/ServerRoom.tsx');
const frame = read('shared-components/PageFrame.tsx');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name));

test('a page cannot forget your picture: the phone header draws it without being asked', () => {
  assert.equal(frame.match(/<PhoneYou /g)?.length, 1);
  assert.match(frame, /\n\s+<PhoneYou className="-mr-4 self-start" \/>/);
  for (const name of files) assert.doesNotMatch(read(name), /phoneYou\b|DrawerOpener/, name);
});

test('only your picture opens the account page', () => {
  assert.deepEqual(files.filter((name) => read(name).includes('id="user-drawer-open"')), ['shared-components/PhoneYou.tsx']);
});

test('the menu button of a group opens its drawer from the left, and the people button is gone', () => {
  const button = room.slice(room.indexOf('function GroupMenuButton('), room.indexOf('export function ServerPage('));
  assert.match(button, /id="group-drawer-open"/);
  assert.match(button, /aria-label="channels and members"/);
  assert.match(button, /<RiMenuLine /);
  assert.match(button, /currentTarget\.focus\(\{ preventScroll: true \}\)/);
  assert.equal(room.match(/id="group-drawer-open"/g)?.length, 1);
  assert.match(room, /<SwipeDrawer id="group-drawer" stack="group" side="left"/);
});

test('one drawer at a time: opening one closes the other', () => {
  assert.match(room, /const openDrawer = \(\) => \{\s*store\.set\(friendsOpenAtom, false\);\s*setDrawer\(true\);/);
  assert.match(room, /store\.sub\(friendsOpenAtom, \(\) => store\.get\(friendsOpenAtom\) && setDrawer\(false\)\)/);
});
