import './alias.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { focusBack, focusFromNowhere } = await import('../src/infra/focus-back.ts');
const { followsEnd, forgetScroll, noteScrollUp, userScrolling, watchScrollIntent } = await import('../src/infra/keyboard.ts');

const WINDOW = 800;
const HEIGHT = 28;

interface Bar {
  on: 'page' | 'list' | 'menu' | 'window';
  top: number;
  bottom: number;
}

interface Screen {
  list: number;
  page?: number;
  fixed?: number;
  grows?: number;
  scrollHeight?: number;
  left?: number;
  bars?: Bar[];
  pad?: number;
  rests?: number[];
}

const POSITION = { page: 'sticky', list: 'absolute', menu: 'fixed', window: 'fixed' };

function screen({ list, page = 0, fixed, grows = 0, scrollHeight, left = 0, bars = [], pad = 0, rests }: Screen) {
  const frames: (() => void)[] = [];
  const LIST = { top: 100, height: 600 };
  const at = { page, list, grown: 0, asked: [] as (boolean | undefined)[] };
  const ways: (string | undefined)[] = [];
  const rect = (top: number, height: number, from = 0) => ({ top, bottom: top + height, height, left: from, right: from + 100, width: 100 });
  const scrolls = (key: 'page' | 'list') => ({
    scrollLeft: 0,
    get scrollTop() {
      return at[key];
    },
    scrollTo({ top: to, left: across, behavior }: { top: number; left: number; behavior?: string }) {
      ways.push(behavior);
      at[key] = key === 'page' && rests ? rests.reduce((best, rest) => (Math.abs(rest - to) < Math.abs(best - to) ? rest : best)) : to;
      this.scrollLeft = across;
    }
  });
  const root = Object.assign(Object.create(scrolls('page')), {
    clientHeight: WINDOW,
    clientWidth: 1280,
    style: { scrollPaddingTop: pad ? `${pad}px` : 'auto', scrollSnapType: rests ? 'y mandatory' : 'none' },
    contains: () => true
  });
  const body = { contains: () => true };
  const laid = bars.map((bar) => ({
    ...bar,
    style: { position: POSITION[bar.on] },
    parentElement: body,
    contains: () => false,
    closest: () => (bar.on === 'menu' ? {} : null),
    getBoundingClientRect: () => rect(bar.top, bar.bottom - bar.top)
  }));
  const box = Object.assign(Object.defineProperties(new EventTarget(), Object.getOwnPropertyDescriptors(scrolls('list'))), {
    ownerDocument: { defaultView: new EventTarget() },
    style: { overflowX: 'hidden', overflowY: 'auto', position: 'static' },
    parentElement: body,
    contains: (one: unknown) => one === button,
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
    contains: (one: unknown) => one === button,
    closest: () => null,
    getBoundingClientRect: () => rect(top(), HEIGHT, left - box.scrollLeft),
    focus: (options?: { preventScroll?: boolean }) => {
      at.asked.push(options?.preventScroll);
      doc.activeElement = button;
    }
  };
  const doc = {
    body,
    documentElement: root,
    activeElement: null as unknown,
    elementsFromPoint: (_: number, y: number) => [...laid.filter((bar) => y >= bar.top && y < bar.bottom), button]
  };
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

test('a button behind the title bar comes back below it', () => {
  const bars: Bar[] = [{ on: 'page', top: 0, bottom: 56 }];
  const hidden = screen({ list: 500, page: 590, bars, pad: 56 });
  hidden.back();
  assert.equal(hidden.top(), 414);
  const half = screen({ list: 500, page: 560, bars, pad: 56 });
  half.back();
  assert.equal(half.top(), 56);
  assert.equal(half.at.list, 500);
});

test('a page brings a button back to the middle of what its title bar leaves free', () => {
  const s = screen({ list: 500, page: 1200, bars: [{ on: 'page', top: 0, bottom: 56 }], pad: 56 });
  s.back();
  assert.equal(s.top(), 414);
});

test('a button high on a page with no title bar stays', () => {
  const s = screen({ list: 500, page: 590, pad: 64 });
  s.back();
  assert.deepEqual([s.at.page, s.at.list], [590, 500]);
});

test('a page that snaps goes on to the nearest rest that shows the button', () => {
  const s = screen({ list: 500, page: -190, rests: [-190, 60, 300, 500] });
  s.back();
  assert.equal(s.at.page, 60);
  const close = screen({ list: 500, page: -190, rests: [-190, -160, 0] });
  close.back();
  assert.equal(close.at.page, -160);
  const behind = screen({ list: 500, page: 590, rests: [0, 300, 590], bars: [{ on: 'page', top: 0, bottom: 56 }], pad: 56 });
  behind.back();
  assert.equal(behind.at.page, 300);
  const never = screen({ list: 500, page: -190, rests: [-190] });
  never.back();
  assert.equal(never.at.page, -190);
});

test('a button under a bar laid over its list comes clear of it', () => {
  const low = screen({ list: 420, bars: [{ on: 'list', top: 672, bottom: 700 }] });
  low.back();
  assert.equal(low.top() + HEIGHT, 672);
  assert.equal(low.at.page, 0);
  const high = screen({ list: 990, bars: [{ on: 'list', top: 100, bottom: 120 }] });
  high.back();
  assert.equal(high.top(), 120);
});

test('a bar that covers a thin edge of the button is cleared too', () => {
  const s = screen({ list: 500, page: 546, bars: [{ on: 'page', top: 0, bottom: 56 }], pad: 56 });
  s.back();
  assert.equal(s.top(), 56);
  const low = screen({ list: 450, bars: [{ on: 'list', top: 676, bottom: 700 }] });
  low.back();
  assert.equal(low.top() + HEIGHT, 676);
});

test('a layer over the whole list is not a bar', () => {
  const s = screen({ list: 500, bars: [{ on: 'list', top: 100, bottom: 700 }] });
  s.back();
  assert.deepEqual([s.at.page, s.at.list], [0, 500]);
});

test('a menu or a window laid over the button scrolls nothing', () => {
  for (const on of ['menu', 'window'] as const) {
    const s = screen({ list: 500, bars: [{ on, top: 560, bottom: 700 }] });
    s.back();
    assert.deepEqual([s.at.page, s.at.list], [0, 500]);
  }
});

test('a button cut by part of a pixel comes back whole', () => {
  const s = screen({ list: 427.3 });
  s.back();
  assert.ok(s.top() + HEIGHT <= 700);
  assert.ok(s.top() + HEIGHT > 699);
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

test('from nowhere: a field somebody went on to keeps the focus, a window around the button gives it up', () => {
  const { doc, box, at } = screen({ list: 500 });
  const button = doc.elementsFromPoint(0, 0).at(-1) as unknown as HTMLElement;
  const field = { contains: (one: unknown) => one === field };
  for (const [from, to] of [
    [null, button],
    [doc.body, button],
    [box, button],
    [field, field]
  ]) {
    doc.activeElement = from;
    focusFromNowhere(button);
    assert.equal(doc.activeElement, to);
  }
  focusFromNowhere(null);
  assert.equal(doc.activeElement, field);
  assert.deepEqual(at.asked, [true, true, true]);
  doc.activeElement = doc.body;
  focusFromNowhere(button, { preventScroll: false });
  assert.deepEqual(at.asked, [true, true, true, false]);
});
