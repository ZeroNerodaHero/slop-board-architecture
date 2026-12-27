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

const opensAt = async (source: string, { data, count = data?.length ?? 0, first }: { data?: string[]; count?: number; first: unknown }) => {
  const parts = 'export { Lo as assemble, Y as part, N as say, et as now, Yt as rows, It as place, Pt as sizes, At as started, ge as opening };';
  const text = `${source}\n${parts}`.replace(/from "(react[^"]*)"/g, (_, name) => `from "${import.meta.resolve(name)}"`);
  const list = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
  const [{ listState }, place, sizes, { didMount }, { initialTopMostItemIndex }] = list.assemble(list.part((all: unknown) => all, [list.rows, list.place, list.sizes, list.started, list.opening]));
  list.say(initialTopMostItemIndex, first);
  list.say(sizes.firstItemIndex, 1000);
  list.say(sizes.data, data);
  list.say(sizes.totalCount, count);
  list.say(place.viewportHeight, 600);
  list.say(place.scrollTop, 0);
  list.say(didMount, true);
  return list.now(listState).items.map(({ index, data }: { index: number; data: unknown }) => [index, data]) as [number, unknown][];
};

const names = Array.from({ length: 100 }, (_, i) => `line ${i}`);
for (const [what, opens, measured] of [
  ['at its end', { data: names, first: { index: 99, align: 'end' } }, [[1099, 'line 99']]],
  ['past its end', { data: names, first: { index: 'LAST' } }, [[1099, 'line 99']]],
  ['in the middle', { data: names, first: { index: 40, align: 'start' } }, [[1040, 'line 40']]],
  ['at its start', { data: names, first: 0 }, [[1000, 'line 0']]],
  ['with one line', { data: ['only'], first: { index: 0, align: 'end' } }, [[1000, 'only']]],
  ['with no lines', { data: [], first: { index: 0, align: 'end' } }, []],
  ['without data', { count: 100, first: { index: 99, align: 'end' } }, [[1099, undefined]]]
] as const)
  test(`a list that opens ${what} measures the line it opens at`, async () => {
    assert.deepEqual(await opensAt(repairVirtuoso(list), opens as never), measured);
  });

const landing = async (source: string) => {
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
  list.hear(place.scrollBy, ({ top }: { top: number }) => scrolls.push(top));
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
