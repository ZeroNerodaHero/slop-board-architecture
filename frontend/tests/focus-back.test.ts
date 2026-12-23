import './alias.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { focusBack } = await import('../src/infra/focus-back.ts');
const { followsEnd, forgetScroll, noteScrollUp, userScrolling, watchScrollIntent } = await import('../src/infra/keyboard.ts');

const WINDOW = 800;
const HEIGHT = 28;

function screen({ list, page = 0, fixed, grows = 0, scrollHeight, left = 0 }: { list: number; page?: number; fixed?: number; grows?: number; scrollHeight?: number; left?: number }) {
  const frames: (() => void)[] = [];
  const LIST = { top: 100, height: 600 };
  const at = { page, list, grown: 0, asked: [] as (boolean | undefined)[] };
  const ways: (string | undefined)[] = [];
  const rect = (top: number, height: number, from = 0) => ({ top, bottom: top + height, left: from, right: from + 100 });
  const scrolls = (key: 'page' | 'list') => ({
    scrollLeft: 0,
    get scrollTop() {
      return at[key];
    },
    scrollTo({ top: to, left: across, behavior }: { top: number; left: number; behavior?: string }) {
      ways.push(behavior);
      at[key] = to;
      this.scrollLeft = across;
    }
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
    scrollHeight,
    clientWidth: 100,
    getBoundingClientRect: () => rect(LIST.top - at.page, LIST.height)
  });
  const top = () => fixed ?? LIST.top - at.page + 1000 + at.grown - at.list;
  const button = {
    style: { overflowX: 'visible', overflowY: 'visible', position: fixed ? 'fixed' : 'static' },
    parentElement: box,
    getBoundingClientRect: () => rect(top(), HEIGHT, left - box.scrollLeft),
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
  const back = (each: (frame: number) => void = () => {}) => {
    focusBack(button as unknown as HTMLElement);
    at.grown = grows;
    for (let n = 0; frames.length > 0; n += 1) {
      assert.ok(n < 20);
      each(n);
      frames.splice(0).forEach((run) => run());
    }
  };
  return { at, top, back, ways, doc, box: box as unknown as HTMLElement };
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
    const unwatch = watchScrollIntent(s.box, () => false);
    forgetScroll(s.box);
    assert.equal(userScrolling(s.box), false);
    s.back();
    assert.equal(userScrolling(s.box), noted);
    unwatch();
  }
});

test('a list that follows its end stays there and keeps following', () => {
  for (const rest of [0, 1, 25, 700]) {
    const s = screen({ list: 2000, scrollHeight: 2600 + rest });
    const unwatch = watchScrollIntent(s.box, () => true);
    forgetScroll(s.box);
    s.back();
    assert.deepEqual(s.at.asked, [true]);
    assert.equal(s.at.list, 2000);
    assert.equal(userScrolling(s.box), false);
    unwatch();
  }
});

test('a list that follows its end still scrolls down or sideways', () => {
  const down = screen({ list: 420, scrollHeight: 1020 });
  const unwatchDown = watchScrollIntent(down.box, () => true);
  forgetScroll(down.box);
  down.back();
  assert.equal(down.top() + HEIGHT, 700);
  assert.equal(userScrolling(down.box), false);
  unwatchDown();
  const side = screen({ list: 2000, scrollHeight: 2600, left: 40 });
  const unwatchSide = watchScrollIntent(side.box, () => true);
  forgetScroll(side.box);
  side.back();
  assert.equal(side.at.list, 2000);
  assert.equal(side.box.scrollLeft, 40);
  assert.equal(userScrolling(side.box), false);
  unwatchSide();
});

test('a list that follows its end stays when a message lands on any frame after escape', () => {
  for (const lands of [0, 1, 2, 5]) {
    const s = screen({ list: 2000, scrollHeight: 2600 });
    const unwatch = watchScrollIntent(s.box, () => true);
    forgetScroll(s.box);
    s.back((frame) => {
      if (frame === lands) Object.assign(s.box, { scrollHeight: 2625 });
    });
    assert.equal(s.at.list, 2000);
    assert.equal(userScrolling(s.box), false);
    unwatch();
  }
});

test('a list that keeps its end keeps the page around it still', () => {
  for (const page of [-190, 50, 300]) {
    const s = screen({ list: 2000, page, scrollHeight: 2600 });
    const unwatch = watchScrollIntent(s.box, () => true);
    s.back();
    assert.deepEqual([s.at.page, s.at.list], [page, 2000]);
    unwatch();
  }
});

test('a list that followed at escape is not pulled back when it lets go right after', () => {
  const s = screen({ list: 2000, scrollHeight: 2600 });
  let follows = true;
  const unwatch = watchScrollIntent(s.box, () => follows);
  s.back(() => {
    follows = false;
  });
  assert.equal(s.at.list, 2000);
  unwatch();
});

test('a list the reader has left scrolls back and lets go', () => {
  const s = screen({ list: 2000, scrollHeight: 2602 });
  const unwatch = watchScrollIntent(s.box, () => false);
  forgetScroll(s.box);
  s.back();
  assert.equal(s.top(), 386);
  assert.equal(userScrolling(s.box), true);
  unwatch();
});

test('a list that still counts as following is left once a hand has scrolled it up', () => {
  const s = screen({ list: 2000, scrollHeight: 2600 });
  const unwatch = watchScrollIntent(s.box, () => true);
  assert.equal(followsEnd(s.box), true);
  forgetScroll(s.box);
  s.at.list = 1980;
  assert.equal(followsEnd(s.box), true);
  s.at.list = 2000;
  assert.equal(followsEnd(s.box), true);
  noteScrollUp(s.box);
  s.at.list = 1980;
  s.box.dispatchEvent(new Event('scroll'));
  assert.equal(followsEnd(s.box), false);
  forgetScroll(s.box);
  s.back();
  assert.equal(s.top(), 386);
  s.at.list = 2000;
  assert.equal(followsEnd(s.box), true);
  unwatch();
  assert.equal(followsEnd(s.box), false);
});

test('every scroll back is at once', () => {
  const s = screen({ list: 0, page: -190 });
  s.back();
  assert.ok(s.ways.length > 0);
  assert.deepEqual([...new Set(s.ways)], ['instant']);
});

test('a focus that moves on ends the scrolling', () => {
  const s = screen({ list: 0, grows: 400 });
  s.back((frame) => {
    if (frame === 0) s.doc.activeElement = null;
  });
  assert.equal(s.top(), 786);
});

test('a row that changes height a few frames late is still followed', () => {
  const s = screen({ list: 0 });
  let late = false;
  s.back((frame) => {
    if (frame !== 5) return;
    late = true;
    s.at.grown = 400;
  });
  assert.ok(late);
  assert.equal(s.top(), 386);
});

test('a list nobody watches scrolls back from its end', () => {
  const s = screen({ list: 2000, scrollHeight: 2600 });
  s.back();
  assert.equal(s.top(), 386);
});

test('a box nobody watches is left alone', () => {
  assert.doesNotThrow(() => noteScrollUp(new EventTarget() as unknown as Element));
});

test('escape in the shared menu goes back through it', () => {
  const src = readFileSync(new URL('../src/shared-components/MenuButton.tsx', import.meta.url), 'utf8');
  assert.match(src, /if \(e\.key === 'Escape'\) \{[^}]*setOpen\(false\);\s*focusBack\(button\.current\);/);
});
