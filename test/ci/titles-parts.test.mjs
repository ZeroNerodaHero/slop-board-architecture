import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { list } from './plan.mjs';

const SCRIPT = fileURLToPath(new URL('../about-block-titles.js', import.meta.url));
const casesOf = (env = {}) => {
  const { ONLY, PART, ...own } = process.env;
  return execFileSync('node', [SCRIPT], { encoding: 'utf8', env: { ...own, ...env, LIST: '1' } }).trim().split('\n');
};

test('the parts of about-block-titles run every case once', () => {
  const runs = list.runs.filter((run) => run.script === 'about-block-titles');
  const parts = runs.map((run) => casesOf(run.env));
  const whole = casesOf();
  assert.ok(runs.length > 1 && whole.length > 1);
  assert.equal(new Set(whole).size, whole.length);
  assert.deepEqual(parts.flat().sort(), whole.sort());
  for (const run of runs) assert.deepEqual(run.engines, ['chromium', 'webkit']);
});
