import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { installBarRoom } from '../src/infra/bar-room.ts';

function computer({ inner = 1280, room = 6, touch = false } = {}) {
  const runs: (() => void)[] = [];
  const kept: string[] = [];
  const at = { overflowY: 'scroll', inner, room };
  const root = {
    get clientWidth() {
      return at.inner - at.room;
    },
    style: { setProperty: (name: string, value: string) => kept.push(`${name} ${value}`) }
  };
  Object.assign(globalThis, {
    document: { documentElement: root },
    window: {
      get innerWidth() {
        return at.inner;
      },
      matchMedia: () => ({ matches: touch }),
      addEventListener: (_: string, run: () => void) => runs.push(run)
    },
    getComputedStyle: () => ({ overflowY: at.overflowY }),
    ResizeObserver: class {
      constructor(run: () => void) {
        runs.push(run);
      }
      observe() {}
    }
  });
  installBarRoom();
  return { at, kept, look: () => runs.forEach((run) => run()) };
}

test('the room of the scrollbar is kept from before a window opens', () => {
  const c = computer();
  assert.deepEqual(c.kept, ['--bar-room 6px']);
  Object.assign(c.at, { overflowY: 'hidden', room: 0 });
  c.look();
  assert.deepEqual(c.kept, ['--bar-room 6px']);
  Object.assign(c.at, { overflowY: 'scroll', room: 6 });
  c.look();
  assert.deepEqual(c.kept, ['--bar-room 6px']);
});

test('a scrollbar that comes or goes with the page is followed', () => {
  const c = computer({ inner: 700, room: 0 });
  assert.deepEqual(c.kept, []);
  c.at.room = 6;
  c.look();
  c.at.room = 0;
  c.look();
  assert.deepEqual(c.kept, ['--bar-room 6px', '--bar-room 0px']);
});

test('a phone keeps no room, also when it is zoomed', () => {
  assert.deepEqual(computer({ inner: 400, room: 10, touch: true }).kept, []);
  assert.deepEqual(computer({ inner: 300, room: -90 }).kept, []);
});

test('every window that stops the page keeps the room of its scrollbar', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  const page = css.match(/html:has\(dialog:modal, \[data-drawer-open\], \[data-sheet-open\]\) \{([^}]*)\}/)?.[1] ?? '';
  for (const line of ['overflow: hidden;', 'scrollbar-gutter: auto;', 'margin-right: var(--bar-room, 0px);']) assert.ok(page.includes(line), line);
  assert.match(readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'), /\ninstallBarRoom\(\);/);
});
