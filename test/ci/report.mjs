import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { list, shardsOf, tasks } from './plan.mjs';

const IN = process.env.IN || 'browser-results';
const only = new RegExp(process.env.SCRIPTS || '');
const ENGINE = { both: 'chromium and webkit', api: 'none, api only' };
const WORDS = { fail: '❌ fail', unrun: '🚧 not run', flaky: '⚠️ flaky pass on rerun', pass: '✅ pass', skipped: '⏭️ skipped' };
const ORDER = Object.keys(WORDS);
const needs = JSON.parse(process.env.NEEDS || '{}');
const shardOf = Object.fromEntries(Object.keys(list.shards).flatMap((pool) => shardsOf(pool, only).flatMap((shard) => shard.ids.split(' ').map((id) => [id, shard.name]))));

function whyNot(task) {
  const onStack = task.on === 'stack' || task.on === 'shield';
  if (needs.frontend && needs.frontend.result !== 'success') return 'the site did not build';
  if (onStack && needs.images && needs.images.result !== 'success') return "the stack's images did not build";
  const file = join(IN, `${shardOf[task.id]}.why`);
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  return task.pool === 'mac' ? 'github had no mac free, or the job stopped before it' : 'its job stopped before it';
}

function resultOf(task) {
  const file = join(IN, `${task.id}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  if (existsSync(join(IN, `${task.id}.started`))) return { result: 'unrun', why: 'its job stopped while it ran', tries: [] };
  return { result: 'unrun', why: whyNot(task), tries: [] };
}

const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('\n', ' ');

const rows = tasks
  .filter((task) => only.test(task.id))
  .map((task) => {
    const got = resultOf(task);
    const last = got.tries.at(-1);
    const why = got.result === 'unrun' ? `${shardOf[task.id]}: ${got.why}` : got.why;
    const note = [task.variant, task.unlisted && 'not in test/ci/scripts.json, so it goes on the built page', why, ...(last?.notes ?? []), got.result === 'fail' && task.bug && `app bug: ${task.bug}`].filter(Boolean).join(', ');
    return { name: task.script, engine: ENGINE[task.engine] || task.engine, result: got.result, seconds: last?.seconds ?? '', note, tries: got.tries };
  });
for (const [name, why] of Object.entries(list.skipped)) rows.push({ name, engine: '', result: 'skipped', seconds: '', note: why, tries: [] });
rows.sort((a, b) => ORDER.indexOf(a.result) - ORDER.indexOf(b.result) || a.name.localeCompare(b.name));

const count = (result) => rows.filter((row) => row.result === result).length;
const out = [
  `## Browser scripts: ${count('pass')} passed, ${count('flaky')} passed on rerun, ${count('fail')} failed, ${count('unrun')} not run, ${count('skipped')} skipped`,
  '',
  '| Script | Engine | Result | Seconds | Note |',
  '| --- | --- | --- | --- | --- |',
  ...rows.map((row) => `| ${row.name} | ${row.engine} | ${WORDS[row.result]} | ${row.seconds} | ${cell(row.note)} |`),
  ''
];
for (const row of rows.filter((one) => one.result === 'fail' || one.result === 'flaky')) {
  for (const [i, one] of row.tries.entries()) {
    if (!one.said.length) continue;
    out.push(`<details><summary>${row.name}, ${row.engine}, try ${i + 1}</summary>`, '', '```', ...one.said.map((line) => line.replaceAll('```', "'''")), '```', '', '</details>', '');
  }
}
out.push(`Not run on their own: ${Object.entries(list.helpers).map(([name, why]) => `${name} (${why})`).join(', ')}.`, '');

console.log(out.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out.join('\n'));
process.exit(count('fail') || count('unrun') ? 1 : 0);
