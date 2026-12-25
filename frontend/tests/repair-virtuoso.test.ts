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
