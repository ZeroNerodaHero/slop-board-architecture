import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { lateName, list, shardsOf, tasks } from './plan.mjs';

const IN = process.env.IN || 'browser-results';
const only = new RegExp(process.env.SCRIPTS || '');
const ENGINE = { both: 'chromium and webkit', api: 'none, api only' };
const WORDS = { fail: '❌ fail', unrun: '🚧 not run', flaky: '⚠️ flaky pass on rerun', pass: '✅ pass', skipped: '⏭️ skipped' };
const ORDER = Object.keys(WORDS);
const needs = JSON.parse(process.env.NEEDS || '{}');
const shardOf = Object.fromEntries(Object.keys(list.shards).flatMap((pool) => shardsOf(pool, only).flatMap((shard) => shard.ids.split(' ').map((id) => [id, shard.name]))));

let jobs;
function noMachine(name) {
  if (!jobs) {
    const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
    try {
      jobs = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${run}/jobs?per_page=100`], { encoding: 'utf8', timeout: 30_000 })).jobs;
    } catch (e) {
      console.log(`github did not say which jobs had a machine: ${e.message}`);
      jobs = [];
    }
  }
  const job = jobs.find((one) => one.name === name);
  if (job?.conclusion !== 'cancelled' || job.runner_name) return;
  return `GitHub had no mac free for ${Math.round((Date.parse(job.completed_at) - Date.parse(job.created_at)) / 60_000)} minutes`;
}

function whyNot(task, name, dir) {
  const onStack = task.on === 'stack' || task.on === 'shield';
  if (needs.frontend && needs.frontend.result !== 'success') return 'the site did not build';
  if (onStack && needs.images && needs.images.result !== 'success') return "the stack's images did not build";
  if (existsSync(join(dir, `${task.id}.started`))) return 'its job stopped while it ran';
  const file = join(dir, `${name}.why`);
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  if (task.pool !== 'mac') return 'its job stopped before it';
  return noMachine(name) || 'GitHub had no mac free, or the job stopped before it';
}

function resultOf(task) {
  const name = shardOf[task.id];
  const read = (dir) => {
    const file = join(dir, `${task.id}.json`);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
  };
  const first = read(IN);
  if (first && first.result !== 'unrun') return first;
  const why = first?.why ?? whyNot(task, name, IN);
  const reasons = [`${name}: ${why}`];
  if (task.pool === 'mac' && needs['mac-again'] && needs['mac-again'].result !== 'skipped') {
    const dir = join(IN, 'second');
    const second = read(dir);
    if (second && second.result !== 'unrun') return { ...second, late: `${why}; ran at the second try` };
    const late = lateName(name, task);
    reasons.push(`${late}: ${second?.why ?? whyNot(task, late, dir)}`);
  }
  return { result: 'unrun', why: reasons.join('; '), tries: [] };
}

const lookUntil = Date.now() + (Number(process.env.LOOK_BACK_SECONDS) || 120) * 1000;

function gh(most, ...args) {
  const timeout = Math.min(most * 1000, lookUntil - Date.now());
  if (timeout <= 0) throw new Error('github took too long');
  return execFileSync('gh', args, { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'pipe'] });
}

function ask(path) {
  const from = `repos/${process.env.GITHUB_REPOSITORY}/${path}`;
  try {
    return JSON.parse(gh(30, 'api', from));
  } catch {
    return JSON.parse(gh(30, 'api', from));
  }
}

function wholeRunBefore() {
  const own = process.env.GITHUB_RUN_ID;
  const { created_at: born } = ask(`actions/runs/${own}`);
  for (let page = 1; page <= 3; page++) {
    const { workflow_runs: runs } = ask(`actions/workflows/browser-scripts.yml/runs?branch=main&event=push&created=%3C${born}&per_page=100&page=${page}`);
    for (const run of runs) {
      const minutes = (Date.parse(run.updated_at) - Date.parse(run.created_at)) / 60_000;
      if (String(run.id) === own || (run.conclusion === 'cancelled' && minutes < 60)) continue;
      const { jobs: all } = ask(`actions/runs/${run.id}/jobs?filter=all&per_page=100`);
      const ended = (name, ...ways) => all.some((job) => job.name === name && ways.includes(job.conclusion));
      if (ended('frontend', 'success') && ended('report', 'success', 'failure')) return run;
    }
    if (!runs.length) break;
  }
  throw new Error('none was found');
}

function resultsOf(run) {
  const dir = mkdtempSync(join(tmpdir(), 'older-results-'));
  const results = {};
  const unread = new Set();
  let cut;
  try {
    for (const part of ['1', '2']) {
      try {
        gh(60, 'run', 'download', String(run.id), '--repo', process.env.GITHUB_REPOSITORY, '--pattern', 'results *', '-D', join(dir, part));
        cut = undefined;
        break;
      } catch (e) {
        cut = e.message;
      }
    }
    for (const file of readdirSync(dir, { recursive: true }).filter((one) => one.endsWith('.json'))) {
      try {
        const { id, result } = JSON.parse(readFileSync(join(dir, file), 'utf8'));
        if (!['pass', 'flaky', 'fail'].includes(result)) continue;
        if (!results[id] || basename(dirname(file)) !== 'second') results[id] = result;
      } catch {
        unread.add(basename(file, '.json'));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!Object.keys(results).length) throw new Error(`run ${run.id} has no results that can be read${cut ? `: ${cut}` : ''}`);
  return { results, broken: [...unread].filter((id) => !results[id]).length, cut };
}

function commitsSince(run) {
  const names = `${run.head_sha.slice(0, 7)} to ${process.env.GITHUB_SHA.slice(0, 7)}`;
  try {
    const { total_commits: total, commits } = ask(`compare/${run.head_sha}...${process.env.GITHUB_SHA}`);
    const lines = commits.map(({ sha, commit }) => `- ${sha.slice(0, 7)} ${short(commit.message.split('\n')[0])}`);
    if (total > lines.length) lines.push(`- and ${total - lines.length} more`);
    return [`<details><summary>${total} commits between the two runs, ${names}</summary>`, '', ...lines, '', '</details>', ''];
  } catch (e) {
    return [`The commits between the two runs could not be read: ${short(e.message)}`, ''];
  }
}

function sinceBefore() {
  if (process.env.GITHUB_EVENT_NAME !== 'push') return [];
  try {
    const run = wholeRunBefore();
    const { results, broken, cut } = resultsOf(run);
    const planned = rows.filter((row) => row.id);
    const red = planned.filter((row) => row.result === 'fail');
    const missing = planned.filter((row) => !results[row.id]).length;
    const named = (some) => [...some.map((row) => `- ${[row.name, row.engine, row.variant].filter(Boolean).join(', ')}`), ''];
    const fresh = red.filter((row) => results[row.id] && results[row.id] !== 'fail');
    const known = red.filter((row) => results[row.id] === 'fail');
    const unsure = red.filter((row) => !results[row.id]);
    const from = [
      `Compared with [the run of ${run.head_sha.slice(0, 7)}](${run.html_url}) on main, started ${run.created_at}.`,
      missing && `${missing} of ${planned.length} scripts have no result there.`,
      broken && `${broken} of its results could not be read.`,
      cut && `Its results did not all come: ${short(cut)}`
    ];
    return [
      `### New red since the last whole run: ${fresh.length || 'none'}`,
      '',
      ...(fresh.length ? named(fresh) : []),
      from.filter(Boolean).join(' '),
      '',
      ...commitsSince(run),
      ...(known.length ? [`### Red in the last whole run too: ${known.length}`, '', ...named(known)] : []),
      ...(unsure.length ? [`### Red, with no result in the last whole run: ${unsure.length}`, '', ...named(unsure)] : [])
    ];
  } catch (e) {
    return [`Not compared with the last whole run on main: ${short(e.message)}`, ''];
  }
}

const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('\n', ' ');
const short = (text) => cell(text).trim().slice(0, 300);

const rows = tasks
  .filter((task) => only.test(task.id))
  .map((task) => {
    const got = resultOf(task);
    const last = got.tries.at(-1);
    const note = [task.variant, task.unlisted && 'not in test/ci/scripts.json, so it goes on the built page', got.late, got.why, ...(last?.notes ?? []), got.result === 'fail' && task.bug && `app bug: ${task.bug}`].filter(Boolean).join(', ');
    return { id: task.id, variant: task.variant, name: task.script, engine: ENGINE[task.engine] || task.engine, result: got.result, seconds: last?.seconds ?? '', note, tries: got.tries };
  });
for (const [name, why] of Object.entries(list.skipped)) rows.push({ name, engine: '', result: 'skipped', seconds: '', note: why, tries: [] });
rows.sort((a, b) => ORDER.indexOf(a.result) - ORDER.indexOf(b.result) || a.name.localeCompare(b.name));

const count = (result) => rows.filter((row) => row.result === result).length;
const out = [
  `## Browser scripts: ${count('pass')} passed, ${count('flaky')} passed on rerun, ${count('fail')} failed, ${count('unrun')} not run, ${count('skipped')} skipped`,
  '',
  ...sinceBefore(),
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
