import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { installBarRoom } from '../src/infra/bar-room.ts';

function computer({ inner = 1280, room = 6, gutter = false, touch = false } = {}) {
  const runs: (() => void)[] = [];
  const resizes: (() => void)[] = [];
  const at = { overflowY: 'scroll', inner, room, kept: '', line: null as unknown, watched: [] as unknown[] };
  const root = {
    get clientWidth() {
      return gutter ? at.inner : at.inner - at.room;
    },
    getBoundingClientRect: () => ({ width: at.inner - at.room + 0.25 }),
    style: {
      setProperty: (name: string, value: string) => (at.kept = `${name} ${value}`),
      removeProperty: () => (at.kept = '')
    }
  };
  Object.assign(globalThis, {
    document: {
      documentElement: root,
      createElement: () => ({ style: { cssText: '' } }),
      body: { appendChild: (line: unknown) => (at.line = line), removeChild: () => undefined }
    },
    window: {
      get innerWidth() {
        return at.inner;
      },
      matchMedia: () => ({ matches: touch }),
      addEventListener: (_: string, run: () => void) => resizes.push(run)
    },
    getComputedStyle: () => ({ overflowY: at.overflowY }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
    ResizeObserver: class {
      constructor(run: () => void) {
        runs.push(run);
      }
      observe(el: unknown) {
        at.watched.push(el);
      }
    }
  });
  installBarRoom();
  return { at, look: () => runs.forEach((run) => run()), resize: () => resizes.forEach((run) => run()) };
}

test('the width of the page is kept, to the part of a pixel, from before a window opens', () => {
  const { at, look } = computer();
  assert.equal(at.kept, '--page-width 1274.25px');
  Object.assign(at, { overflowY: 'hidden', room: 0 });
  look();
  assert.equal(at.kept, '--page-width 1274.25px');
  Object.assign(at, { overflowY: 'scroll', room: 6 });
  look();
  assert.equal(at.kept, '--page-width 1274.25px');
});

test('a browser that is resized behind a window is followed', () => {
  const { at, resize } = computer();
  Object.assign(at, { overflowY: 'hidden', room: 0, inner: 900 });
  resize();
  assert.equal(at.kept, '--page-width 894px');
  Object.assign(at, { overflowY: 'scroll', room: 6 });
  resize();
  assert.equal(at.kept, '--page-width 894.25px');
});

test('a scrollbar that comes or goes with the page is followed', () => {
  const { at, look } = computer({ inner: 700, room: 0 });
  assert.equal(at.kept, '');
  at.room = 6;
  look();
  assert.equal(at.kept, '--page-width 694.25px');
  at.room = 0;
  look();
  assert.equal(at.kept, '');
});

test('room the browser keeps for a scrollbar that is not there is held too', () => {
  const { at, look } = computer({ inner: 390, gutter: true });
  assert.equal(at.kept, '--page-width 384.25px');
  Object.assign(at, { overflowY: 'hidden', room: 0 });
  look();
  assert.equal(at.kept, '--page-width 384.25px');
});

test('only an empty line across the window is watched, never the page and its height', () => {
  const { at } = computer();
  assert.ok(at.line);
  assert.deepEqual(at.watched, [at.line]);
});

test('a phone holds no width, also when it is zoomed', () => {
  assert.equal(computer({ inner: 400, room: 10, touch: true }).at.kept, '');
  assert.equal(computer({ inner: 300, room: -90 }).at.kept, '');
});

test('every window that stops the page holds its width', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  const page = css.match(/html:has\(dialog:modal, \[data-drawer-open\], \[data-sheet-open\]\) \{([^}]*)\}/)?.[1] ?? '';
  for (const line of ['overflow: hidden;', 'scrollbar-gutter: auto;', 'max-width: var(--page-width, none);']) assert.ok(page.includes(line), line);
  assert.match(readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'), /\ninstallBarRoom\(\);/);
});
