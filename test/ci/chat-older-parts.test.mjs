import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { list } from './plan.mjs';

const SCRIPT = fileURLToPath(new URL('../chat-older.js', import.meta.url));
const casesOf = (engine, env) => execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env, LIST: '1', ...(engine === 'webkit' && { WEBKIT: '1' }) } }).trim().split('\n');

for (const engine of ['chromium', 'webkit']) {
  test(`every case of chat-older runs once in ${engine}`, () => {
    const all = casesOf(engine);
    assert.equal(new Set(all).size, all.length);
    const parts = list.runs.filter((run) => run.script === 'chat-older' && run.engines.includes(engine)).map((run) => casesOf(engine, run.env));
    for (const part of parts) assert.ok(part[0], 'a part without a case');
    assert.deepEqual(parts.flat().sort(), all.sort());
  });
}
