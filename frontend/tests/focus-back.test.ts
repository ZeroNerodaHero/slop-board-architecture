import './alias.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { focusBack } = await import('../src/infra/focus-back.ts');
const { forgetScroll, noteScrollUp, userScrolling, watchScrollIntent } = await import('../src/infra/keyboard.ts');

const WINDOW = 800;
const HEIGHT = 28;

function screen({ list, page = 0, fixed, grows = 0 }: { list: number; page?: number; fixed?: number; grows?: number }) {
  const frames: (() => void)[] = [];
  const LIST = { top: 100, height: 600 };
  const at = { page, list, grown: 0, asked: [] as (boolean | undefined)[] };
  const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 100 });
  const scrolls = (key: 'page' | 'list') => ({
    scrollLeft: 0,
    get scrollTop() {
      return at[key];
    },
    scrollTo: ({ top: to }: { top: number }) => (at[key] = to)
  });
  const root = Object.assign(Object.create(scrolls('page')), { clientHeight: WINDOW, clientWidth: 1280 });
  const body = {};
  const box = Object.assign(Object.defineProperties(new EventTarget(), Object.getOwnPropertyDescriptors(scrolls('list'))), {
    ownerDocument: { defaultView: new EventTarget() },
    style: { overflowX: 'hidden', overflowY: 'auto', position: 'static' },
    parentElement: body,
    clientTop: 0,
    clientLeft: 0,
    clientHeight: LIST.height,
    clientWidth: 100,
    getBoundingClientRect: () => rect(LIST.top - at.page, LIST.height)
  });
  const top = () => fixed ?? LIST.top - at.page + 1000 + at.grown - at.list;
  const button = {
    style: { overflowX: 'visible', overflowY: 'visible', position: fixed ? 'fixed' : 'static' },
    parentElement: box,
    getBoundingClientRect: () => rect(top(), HEIGHT),
    focus: (options?: { preventScroll?: boolean }) => {
      at.asked.push(options?.preventScroll);
      doc.activeElement = button;
    }
  };
  const doc = { body, documentElement: root, activeElement: null as unknown };
  Object.assign(globalThis, {
    window: globalThis,
    document: doc,
    getComputedStyle: (el: { style: unknown }) => el.style,
    requestAnimationFrame: (run: () => void) => frames.push(run)
  });
  const back = () => {
    focusBack(button as unknown as HTMLElement);
    at.grown = grows;
    for (let n = 0; frames.length > 0; n += 1) {
      assert.ok(n < 20);
      frames.splice(0).forEach((run) => run());
    }
  };
  return { at, top, back, box: box as unknown as HTMLElement };
}

test('a button in view takes the focus and nothing scrolls', () => {
  for (const list of [500, 1000 - 600 + HEIGHT, 1000]) {
    const s = screen({ list });
    s.back();
    assert.deepEqual(s.at, { page: 0, list, grown: 0, asked: [true] });
  }
});

test('a fixed button never scrolls the box it is written in, or the page', () => {
  for (const fixed of [20, 900]) {
    const s = screen({ list: 0, fixed });
    s.back();
    assert.deepEqual(s.at, { page: 0, list: 0, grown: 0, asked: [true] });
  }
});

test('a button scrolled out of its list comes back to its middle', () => {
  for (const list of [0, 1028, 3000]) {
    const s = screen({ list });
    s.back();
    assert.deepEqual(s.at.asked, [true]);
    assert.equal(s.top(), 386);
  }
});

test('a button cut off by an edge of its list comes back to that edge', () => {
  const above = screen({ list: 1010 });
  above.back();
  assert.equal(above.top(), 100);
  const below = screen({ list: 420 });
  below.back();
  assert.equal(below.top() + HEIGHT, 700);
});

test('a page that hides the button scrolls, and its list stays', () => {
  const cut = screen({ list: 500, page: -190 });
  cut.back();
  assert.equal(cut.at.list, 500);
  assert.equal(cut.top() + HEIGHT, WINDOW);
  const out = screen({ list: 500, page: -400 });
  out.back();
  assert.equal(out.at.list, 500);
  assert.equal(out.top(), 386);
});

test('rows that change height after the scroll do not push the button out again', () => {
  const s = screen({ list: 0, grows: 400 });
  s.back();
  assert.equal(s.top(), 386);
});

test('a list that follows its end lets go only when it has to scroll back', () => {
  for (const [list, noted] of [
    [500, false],
    [2000, true]
  ] as const) {
    const s = screen({ list });
    const unwatch = watchScrollIntent(s.box);
    forgetScroll(s.box);
    assert.equal(userScrolling(s.box), false);
    s.back();
    assert.equal(userScrolling(s.box), noted);
    unwatch();
  }
});

test('a box nobody watches is left alone', () => {
  assert.doesNotThrow(() => noteScrollUp(new EventTarget() as unknown as Element));
});

test('escape in the shared menu goes back through it', () => {
  const src = readFileSync(new URL('../src/shared-components/MenuButton.tsx', import.meta.url), 'utf8');
  assert.match(src, /if \(e\.key === 'Escape'\) \{[^}]*setOpen\(false\);\s*focusBack\(button\.current\);/);
});
