import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { repairedVirtuoso, repairVirtuoso } from '../scripts/repair-virtuoso.ts';

const list = readFileSync(new URL('../node_modules/react-virtuoso/dist/index.mjs', import.meta.url), 'utf8');

test('the installed list takes the repair once', () => {
  const repaired = repairVirtuoso(list);
  assert.notEqual(repaired, list);
  assert.throws(() => repairVirtuoso(repaired), /react-virtuoso changed/);
});

test('a list the repair does not fit stops the build', () => {
  assert.throws(() => repairVirtuoso(''), /react-virtuoso changed/);
  assert.throws(() => repairVirtuoso(list + list), /react-virtuoso changed/);
});

test('a build the repair did not reach stops, also after one it did', () => {
  const plugin = repairedVirtuoso();
  const build = (id: string) => {
    plugin.transform(list, id);
    plugin.generateBundle({} as never, { 'chat.js': { type: 'chunk', moduleIds: [id] } } as never);
  };
  const moved = '/app/node_modules/react-virtuoso/dist/react-virtuoso.mjs';
  const usual = '/app/node_modules/react-virtuoso/dist/index.mjs';
  assert.throws(() => build(moved), /reached no file/);
  build(usual);
  build(usual);
  assert.throws(() => build(moved), /reached no file/);
});

const drawnRows = async (source: string) => {
  const parts = 'export { Lo as assemble, Y as part, N as say, et as now, Yt as rows, It as place, Pt as sizes, At as started };';
  const text = `${source}\n${parts}`.replace(/from "(react[^"]*)"/g, (_, name) => `from "${import.meta.resolve(name)}"`);
  const list = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
  const [{ listState }, place, sizes, { didMount }] = list.assemble(list.part((all: unknown) => all, [list.rows, list.place, list.sizes, list.started]));
  const items = Array.from({ length: 100 }, (_, i) => i);
  list.say(sizes.totalCount, 100);
  list.say(sizes.sizeRanges, [{ startIndex: 0, endIndex: 0, size: 26 }]);
  list.say(place.viewportHeight, 600);
  list.say(didMount, true);
  return {
    items,
    say: (name: string, value: unknown) => list.say(place[name] ?? sizes[name], value),
    rows: () => list.now(listState).items.map((row: { index: number }) => row.index) as number[]
  };
};

test('rows drawn on a guess stay until they are measured, also past the guessed end', async () => {
  const { say, rows } = await drawnRows(repairVirtuoso(list));
  say('scrollTop', 2000);
  const before = rows();
  assert.ok(before.length > 0 && before.at(-1) === 99, `${before.length} rows, the last is ${before.at(-1)}`);
  say('scrollTop', 3688);
  assert.deepEqual(rows(), before);
  say('sizeRanges', [{ startIndex: before[0], endIndex: 99, size: 73 }]);
  assert.ok(rows().includes(99), `after measuring: ${rows().join(' ')}`);
});

test('rows go when the list got shorter or its rows smaller', async () => {
  for (const [name, value] of [['totalCount', 20], ['sizeRanges', [{ startIndex: 0, endIndex: 99, size: 10 }]]] as const) {
    const { say, rows } = await drawnRows(repairVirtuoso(list));
    say('scrollTop', 2000);
    const before = rows();
    say(name, value);
    assert.notDeepEqual(rows(), before, name);
  }
});

type Paid = { top: number; lifts?: boolean };

const landing = async (source: string, hears: (scroll: Paid) => void = () => undefined) => {
  const parts = 'export { Lo as assemble, Y as part, N as say, et as now, X as hear, Yt as rows, It as place, Pt as sizes, At as started, ur as upward, Ze as pauses };';
  const text = `${source}\n${parts}`.replace(/from "(react[^"]*)"/g, (_, name) => `from "${import.meta.resolve(name)}"`);
  const list = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
  const [{ listState }, place, sizes, { didMount }, , { recalcInProgress }] = list.assemble(list.part((all: unknown) => all, [list.rows, list.place, list.sizes, list.started, list.upward, list.pauses]));
  const scrolls: number[] = [];
  const say = (name: string, value: unknown) => list.say(place[name] ?? sizes[name], value);
  say('firstItemIndex', 1000);
  say('totalCount', 150);
  say('sizeRanges', [{ startIndex: 0, endIndex: 149, size: 40 }]);
  say('viewportHeight', 600);
  list.say(didMount, true);
  say('scrollTop', 800);
  list.hear(place.scrollBy, (scroll: Paid) => {
    scrolls.push(scroll.top);
    hears(scroll);
  });
  return {
    say,
    scrolls,
    paused: () => list.now(recalcInProgress) as boolean,
    space: () => list.now(place.deviation) as number,
    rows: () => list.now(listState).items.map((row: { index: number }) => row.index) as number[]
  };
};

for (const [when, scrolled] of [['after the list went down by its height', true], ['before the list went down by its height', false]] as const)
  test(`a line that goes as an older page is put in, ${when}, leaves the drawn rows and takes its height off`, async () => {
    const frames: (() => void)[] = [];
    Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => frames.push(run) });
    const { say, scrolls, paused, space, rows } = await landing(repairVirtuoso(list));
    const before = rows();
    say('totalCount', 200);
    say('firstItemIndex', 950);
    if (scrolled) say('deviationCommitted', space());
    assert.deepEqual([paused(), space(), scrolls], [true, 2000, scrolled ? [2000] : []]);
    say('totalCount', 199);
    say('firstItemIndex', 951);
    assert.equal(paused(), true);
    assert.deepEqual(rows(), before);
    assert.equal(space(), 1960);
    if (!scrolled) say('deviationCommitted', space());
    assert.equal(scrolls.reduce((sum, by) => sum + by, 0), 1960);
    while (frames.length > 0) frames.shift()!();
    assert.deepEqual([paused(), space()], [false, 0]);
  });

for (const [last, tops] of [['up', [900, 800]], ['down', [700, 800]]] as const)
  test(`rows of an older page that turn out taller are taken off after a scroll ${last}`, async () => {
    const frames: (() => void)[] = [];
    Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => frames.push(run) });
    const { say, scrolls, space } = await landing(repairVirtuoso(list));
    const at = (scrollTop: number) => {
      say('scrollContainerState', { scrollHeight: 9000, scrollTop, viewportHeight: 600 });
      say('scrollTop', scrollTop);
    };
    tops.forEach(at);
    say('totalCount', 200);
    say('firstItemIndex', 950);
    say('deviationCommitted', space());
    assert.deepEqual(scrolls, [2000]);
    at(2800);
    for (const run of frames.splice(0)) run();
    say('sizeRanges', [{ startIndex: 65, endIndex: 65, size: 100 }]);
    assert.deepEqual(scrolls, [2000, 60]);
  });

for (const [browser, userAgent, waits] of [
  ['safari', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', true],
  ['chrome', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', false]
] as const)
  test(`a line that goes while the wheel turns ${waits ? 'waits for the wheel to rest' : 'is taken off at once'} in ${browser}`, async (t) => {
    const heard: Record<string, (e: object) => void> = {};
    let frames: (() => void)[] = [];
    let now = 5000;
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent, maxTouchPoints: 0 } });
    Object.assign(globalThis, {
      window: { addEventListener: (type: string, run: (e: object) => void) => (heard[type] ??= run) },
      requestAnimationFrame: (run: () => void) => frames.push(run)
    });
    t.mock.method(performance, 'now', () => now);
    t.after(() => {
      Object.defineProperty(globalThis, 'navigator', had);
      Reflect.deleteProperty(globalThis, 'window');
    });
    const paid: Paid[] = [];
    const { say, space } = await landing(`${repairVirtuoso(list)}\nconst testedIn = '${browser}';`, (scroll) => paid.push(scroll));
    const pass = (ms: number) => {
      for (const until = now + ms; now < until; ) {
        now += 16;
        const due = frames;
        frames = [];
        for (const run of due) run();
      }
    };
    heard.wheel!({ deltaY: -40 });
    say('totalCount', 149);
    say('firstItemIndex', 1001);
    assert.deepEqual([space(), paid.map(({ top }) => top)], waits ? [40, []] : [0, [-40]]);
    pass(700);
    await new Promise((done) => setTimeout(done, 5));
    pass(80);
    assert.equal(paid.length, waits ? 0 : 1, 'paid while the wheel may still turn');
    pass(200);
    assert.deepEqual([space(), paid.map(({ top }) => top)], [0, [-40]]);
    if (waits) assert.equal(paid[0]!.lifts, true);
  });

const stepOf = (source: string) => {
  const own = ['told', 'firmly', 'lifted'].map((name) => new RegExp(`^function ${name}\\(.*?^}$`, 'ms').exec(source)![0]);
  const step = /i\.current\.steps\?\.\(\);.*?told\(i\.current\);/s.exec(source)![0];
  return new Function('i', 'h', `${own.join('\n')}\n${step}`) as (i: { current: object }, h: object) => void;
};

const stepped = (h: { top: number }) => {
  const MOST = 600;
  const rows = { style: { marginTop: '0px' } };
  const heard: { scrolled: number; counted: number }[] = [];
  let top = 500;
  const el = {
    style: { overflowY: 'auto' },
    offsetHeight: 400,
    corrected: 7,
    get scrollTop() {
      return top;
    },
    set scrollTop(to: number) {
      top = Math.max(0, Math.min(to, MOST));
    },
    scrollBy(by: number | { top: number }, down = 0) {
      this.scrollTop += typeof by === 'number' ? down : by.top;
    },
    querySelector: () => rows,
    dispatchEvent: () => heard.push({ scrolled: top - 500, counted: el.corrected - 7 })
  };
  stepOf(repairVirtuoso(list))({ current: el }, h);
  return { heard, scrolled: top - 500, counted: el.corrected - 7 };
};

for (const [way, how, events] of [
  ['plain', {}, 0],
  ['firm', { firm: true }, 1],
  ['lifted', { lifts: true }, 1],
  ['for a cut', { cut: true }, 1],
  ['for a page', { page: true }, 1]
] as const)
  for (const [by, goes] of [[60, 60], [-60, -60], [243, 100]] as const)
    test(`a step of the list, ${way}, by ${by} px is counted once, as far as it went, before anybody hears of it`, () => {
      const { heard, scrolled, counted } = stepped({ top: by, ...how });
      assert.equal(scrolled, goes);
      assert.equal(counted, goes);
      assert.deepEqual(heard, Array.from({ length: events }, () => ({ scrolled: goes, counted: goes })));
    });
