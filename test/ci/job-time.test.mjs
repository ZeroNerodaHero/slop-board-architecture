import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { list, shardsOf, tasks } from './plan.mjs';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const flow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.parse_file(ARGV[0]).to_ruby)', at('../../.github/workflows/browser-scripts.yml')], { encoding: 'utf8' }));
const pools = Object.keys(list.shards);
const START = 150;
const SPARE = 180;

test('every script has its planned seconds', () => {
  for (const task of tasks) assert.ok(Number.isInteger(task.seconds) && task.seconds > 0, `${task.id}: ${JSON.stringify(task.seconds)}`);
  for (const run of list.runs) if (typeof run.seconds === 'object') assert.deepEqual(Object.keys(run.seconds), run.engines, run.script);
});

test('every script is in one job', () => {
  const planned = pools.flatMap((pool) => shardsOf(pool, /(?:)/)).flatMap((shard) => shard.ids.split(' '));
  assert.deepEqual(planned.sort(), tasks.map((task) => task.id).sort());
});

for (const pool of pools.filter((one) => !list.lanes[one])) {
  test(`every ${pool} job has time for its start, its scripts and a second try of its two longest`, () => {
    const room = flow.jobs[pool === 'stack' || pool === 'shield' ? 'stack' : 'pages']['timeout-minutes'] * 60 - START - SPARE;
    for (const shard of shardsOf(pool, /(?:)/)) {
      const seconds = shard.ids.split(' ').map((id) => tasks.find((task) => task.id === id).seconds).sort((a, b) => b - a);
      const need = [...seconds, ...seconds.slice(0, 2)].reduce((a, b) => a + b);
      assert.ok(need <= room, `${shard.name} needs ${need} s and has ${room} s`);
    }
  });
}

test('the jobs know their own limit and hand on their results when they are cut', () => {
  for (const job of [flow.jobs.pages, flow.jobs['mac-again'], flow.jobs.stack]) {
    assert.equal(job['timeout-minutes'], list.job?.minutes);
    assert.match(job.steps[0].run, /^echo "JOB_STARTED=\$\(date \+%s\)" >> "\$GITHUB_ENV"$/);
    const upload = job.steps.find((step) => step.with?.path === 'browser-results');
    assert.equal(upload.if, 'always()');
  }
  assert.ok(list.job.closing < list.job.spare);
});

function bed(t, runs, { jobs = 1, job = { minutes: 40, start: START, spare: SPARE, closing: 90 }, lanes = {} } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'job-time-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'test/ci'), { recursive: true });
  for (const file of ['plan.mjs', 'run.mjs', 'report.mjs']) copyFileSync(at(file), join(dir, 'test/ci', file));
  writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
  for (const [script, { body = '' }] of Object.entries(runs)) writeFileSync(join(dir, `test/${script}.js`), body);
  const lines = Object.entries(runs).map(([script, { seconds }]) => ({ script, on: 'build', engines: ['chromium'], seconds }));
  writeFileSync(join(dir, 'test/ci/scripts.json'), JSON.stringify({ shards: { pages: jobs }, job, lanes, helpers: {}, skipped: {}, runs: lines }));
  const out = join(dir, 'results');
  mkdirSync(out);
  const node = (file, env) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(dir, 'test/ci', file)], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, OUT: out, IN: out, ...env } });
    return { status, said: stdout + stderr };
  };
  const result = (script) => JSON.parse(readFileSync(join(out, `${script}-chromium.json`), 'utf8'));
  return { out, node, result };
}

const PASS = "console.log('PASS  it works');";
const leaving = (seconds) => String(Math.floor(Date.now() / 1000) + seconds - 540);
const SHORT = { minutes: 10, start: 0, spare: 60, closing: 60 };

test('a script with no room for a second try fails the plan', (t) => {
  const { status, said } = bed(t, { slow: { seconds: 1100 }, quick: { seconds: 5 } }).node('plan.mjs');
  assert.notEqual(status, 0, said);
  assert.match(said, /slow-chromium is planned at 1100 s/);
});

test('jobs are added until every one has room', (t) => {
  const { status, said } = bed(t, { a: { seconds: 600 }, b: { seconds: 600 }, c: { seconds: 600 }, d: { seconds: 50 } }).node('plan.mjs');
  assert.equal(status, 0, said);
  const jobs = JSON.parse(/^pages=(.*)$/m.exec(said)[1]);
  assert.deepEqual(jobs.map((job) => job.ids), ['a-chromium d-chromium', 'b-chromium', 'c-chromium']);
});

test('scripts that run side by side share the time', (t) => {
  const runs = { a: { seconds: 900 }, b: { seconds: 900 }, c: { seconds: 900 } };
  const { said } = bed(t, runs, { lanes: { pages: 3 } }).node('plan.mjs');
  assert.equal(JSON.parse(/^pages=(.*)$/m.exec(said)[1]).length, 1);
});

test('no job is left empty when scripts run side by side', (t) => {
  const { status, said } = bed(t, { a: { seconds: 350 }, b: { seconds: 350 } }, { jobs: 2, lanes: { pages: 3 } }).node('plan.mjs');
  assert.equal(status, 0, said);
  assert.deepEqual(JSON.parse(/^pages=(.*)$/m.exec(said)[1]).map((job) => job.ids), ['a-chromium', 'b-chromium']);
});

test('a second try that is stopped at the limit is told as that', (t) => {
  const body = "import { existsSync, writeFileSync } from 'node:fs'; if (existsSync('once')) setInterval(() => {}, 1000); else { writeFileSync('once', ''); console.log('FAIL  it breaks'); process.exitCode = 1; }";
  const { node, result } = bed(t, { red: { seconds: 1, body } }, { job: SHORT });
  assert.equal(node('run.mjs', { IDS: 'red-chromium', JOB_STARTED: leaving(8) }).status, 1);
  assert.deepEqual([result('red').result, result('red').why, result('red').tries.length], ['fail', "it failed once, and its second try was stopped when its job's time was up", 1]);
});

test('near its limit a job starts nothing new, stops what runs and writes down both', (t) => {
  const { node, result, out } = bed(t, { quick: { seconds: 1, body: PASS }, hangs: { seconds: 1, body: 'setInterval(() => {}, 1000);' }, long: { seconds: 50, body: PASS }, last: { seconds: 1, body: PASS } }, { job: SHORT });
  const { status, said } = node('run.mjs', { IDS: 'quick-chromium long-chromium hangs-chromium last-chromium', JOB_STARTED: leaving(8) });
  assert.equal(status, 1, said);
  assert.equal(result('quick').result, 'pass');
  assert.deepEqual([result('long').result, result('long').why], ['unrun', 'its job had no time left for it']);
  assert.ok(!existsSync(join(out, 'long-chromium.started')));
  assert.deepEqual([result('hangs').result, result('hangs').why], ['unrun', "it was stopped while it ran, its job's time was up"]);
  assert.equal(result('last').result, 'unrun');
  const report = node('report.mjs');
  assert.equal(report.status, 1);
  assert.match(report.said, /1 passed, 0 passed on rerun, 0 failed, 3 not run/);
});

test('a failure with no time for a second try stays a failure and says so', (t) => {
  const { node, result } = bed(t, { red: { seconds: 60, body: "setTimeout(() => { console.log('FAIL  it breaks'); process.exit(1); }, 8000);" } }, { job: SHORT });
  const { status, said } = node('run.mjs', { IDS: 'red-chromium', JOB_STARTED: leaving(67) });
  assert.equal(status, 1, said);
  const { result: got, why, tries } = result('red');
  assert.deepEqual([got, why, tries.length], ['fail', 'it failed once, its job had no time for a second try', 1]);
});

test('without a limit a failure is tried twice', (t) => {
  const { node, result } = bed(t, { red: { seconds: 5, body: "console.log('FAIL  it breaks'); process.exit(1);" } });
  assert.equal(node('run.mjs', { IDS: 'red-chromium' }).status, 1);
  assert.deepEqual([result('red').result, result('red').tries.length], ['fail', 2]);
});

test('a planned script without a result is told as not run, with its job, and the end is red', (t) => {
  const { node, out } = bed(t, { a: { seconds: 5 }, b: { seconds: 5 }, c: { seconds: 5 } });
  const passed = (script) => writeFileSync(join(out, `${script}-chromium.json`), JSON.stringify({ id: `${script}-chromium`, result: 'pass', tries: [{ seconds: 3, said: [] }] }));
  passed('a');
  writeFileSync(join(out, 'b-chromium.started'), '');
  const { status, said } = node('report.mjs');
  assert.equal(status, 1, said);
  assert.match(said, /1 passed, 0 passed on rerun, 0 failed, 2 not run/);
  assert.match(said, /\| b \| chromium \| 🚧 not run \|  \| pages 1: its job stopped while it ran \|/);
  assert.match(said, /\| c \| chromium \| 🚧 not run \|  \| pages 1: its job stopped before it \|/);
  passed('b');
  passed('c');
  assert.equal(node('report.mjs').status, 0);
});
