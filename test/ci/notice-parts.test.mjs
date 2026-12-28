import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { list } from './plan.mjs';

test('every part of notice-typing is in the list once', () => {
  const source = readFileSync(new URL('../notice-typing.js', import.meta.url), 'utf8');
  const parts = [...source.split('const PARTS = [')[1].split('\n];')[0].matchAll(/^ {2}\['([^']+)', /gm)].map(([, part]) => part);
  const runs = list.runs.filter((run) => run.script === 'notice-typing');
  assert.equal(parts.at(-1), 'rest');
  assert.deepEqual(runs.map((run) => run.env.PART), parts);
  for (const run of runs) assert.deepEqual([run.variant, run.engines], [run.env.PART, ['chromium', 'webkit']]);
});
