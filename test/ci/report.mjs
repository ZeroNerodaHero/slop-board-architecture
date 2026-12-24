import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { list, tasks, unlisted } from './plan.mjs';

const IN = process.env.IN || 'browser-results';
const only = new RegExp(process.env.SCRIPTS || '');
const ENGINE = { both: 'chromium and webkit', api: 'none, api only' };
const WORDS = { fail: '❌ fail', flaky: '⚠️ flaky pass on rerun', pass: '✅ pass', skipped: '⏭️ skipped' };
const ORDER = Object.keys(WORDS);
const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('\n', ' ');

const rows = tasks
  .filter((task) => only.test(task.id))
  .map((task) => {
    const file = join(IN, `${task.id}.json`);
    const got = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { result: 'fail', tries: [{ seconds: 0, said: [task.pool === 'mac' ? 'did not run: github had no mac free, or the job stopped before it' : 'did not run: the job stopped before it'] }] };
    const note = [task.variant, !existsSync(file) && got.tries[0].said[0], got.result === 'fail' && task.bug && `app bug: ${task.bug}`].filter(Boolean).join(', ');
    return { name: task.script, engine: ENGINE[task.engine] || task.engine, result: got.result, seconds: got.tries.at(-1).seconds, note, tries: got.tries };
  });
for (const [name, why] of Object.entries(list.skipped)) rows.push({ name, engine: '', result: 'skipped', seconds: '', note: why, tries: [] });
for (const name of unlisted()) rows.push({ name, engine: '', result: 'fail', seconds: '', note: 'not in test/ci/scripts.json, so nothing runs it', tries: [] });
rows.sort((a, b) => ORDER.indexOf(a.result) - ORDER.indexOf(b.result) || a.name.localeCompare(b.name));

const count = (result) => rows.filter((row) => row.result === result).length;
const out = [
  `## Browser scripts: ${count('pass')} passed, ${count('flaky')} passed on rerun, ${count('fail')} failed, ${count('skipped')} skipped`,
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
process.exit(count('fail') ? 1 : 0);
