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
