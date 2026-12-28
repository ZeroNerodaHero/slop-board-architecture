import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { shardsOf } from './plan.mjs';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const flow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.parse_file(ARGV[0]).to_ruby)', at('../../.github/workflows/browser-scripts.yml')], { encoding: 'utf8' }));
const pages = flow.jobs.pages;
const late = flow.jobs['mac-again'] ?? {};

const valueOf = (text, known) => {
  const inside = /^\$\{\{(.*)\}\}$/s.exec(text)[1];
  const names = {
    fromJSON: JSON.parse,
    format: (line, ...parts) => line.replace(/\{(\d)\}/g, (_, i) => parts[i] ?? ''),
    cancelled: () => false,
    ...known
  };
  return new Function(...Object.keys(names), `return ${inside}`)(...Object.values(names));
};

function bed(t, { shards = 1, seconds = 5, intel = [] } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mac-again-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'test/ci'), { recursive: true });
  mkdirSync(join(dir, 'browser-results'));
  for (const file of ['plan.mjs', 'run.mjs', 'report.mjs', 'why.mjs']) copyFileSync(at(file), join(dir, 'test/ci', file));
  writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
  const runs = ['fonts', 'video', 'plain'].map((script) => ({ script, on: 'build', engines: ['webkit'], seconds, ...(script !== 'plain' && { mac: ['webkit'] }), ...(intel.includes(script) && { intel: ['webkit'] }) }));
  for (const { script } of runs) writeFileSync(join(dir, `test/${script}.js`), "console.log('PASS  it works');");
  writeFileSync(join(dir, 'test/ci/scripts.json'), JSON.stringify({ shards: { mac: shards, pages: 1 }, job: { minutes: 40, start: 150, spare: 180, closing: 90 }, lanes: {}, helpers: {}, skipped: {}, runs }));
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\necho "$*" >> "${dir}/asked"\ncat "${dir}/jobs.json"\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  const node = (file, env = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(dir, 'test/ci', file)], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '5', ...env } });
    return { status, said: stdout + stderr };
  };
  const plan = () => {
    const { status, said } = node('plan.mjs');
    assert.equal(status, 0, said);
    return Object.fromEntries(['pages', 'second'].map((key) => [key, new RegExp(`^${key}=(.*)$`, 'm').exec(said)?.[1]]));
  };
  const runJob = (shard, OUT) => {
    writeFileSync(join(dir, 'output'), '');
    assert.equal(node('run.mjs', { IDS: shard.ids, GITHUB_OUTPUT: join(dir, 'output'), ...(OUT && { OUT }) }).status, 0);
    return Object.fromEntries(readFileSync(join(dir, 'output'), 'utf8').split('\n').filter(Boolean).map((line) => line.split('=')));
  };
  const jobs = (...list) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify({ jobs: list }));
  const report = (result) => node('report.mjs', { NEEDS: JSON.stringify({ frontend: { result: 'success' }, 'mac-again': { result } }) });
  return { dir, node, plan, runJob, jobs, report };
}

const outputsOf = (shards, ran) => {
  const got = {};
  for (const shard of shards) {
    for (const [name, text] of Object.entries(pages.outputs ?? {})) {
      const value = valueOf(text, { matrix: { shard }, steps: { run: { outputs: ran[shard.name] ?? {} } } });
      if (value) got[name] = value;
    }
  }
  return got;
};
const secondOf = (plan, outputs, frontend = 'success') => {
  const needs = { plan: { outputs: plan }, frontend: { result: frontend }, pages: { outputs } };
  return late.if && valueOf(late.if, { needs }) ? valueOf(late.strategy.matrix.shard, { needs }) : [];
};
const job = (name, minutes, runner_name = '') => ({ name, conclusion: 'cancelled', runner_name, created_at: '2026-12-28T16:24:25Z', completed_at: new Date(Date.parse('2026-12-28T16:24:25Z') + minutes * 60_000 + 1000).toISOString() });
const ROWS = ['fonts', 'video'];

test('a first try with results plans no second one', (t) => {
  const { plan, runJob } = bed(t);
  const planned = plan();
  const shards = JSON.parse(planned.pages);
  const ran = Object.fromEntries(shards.map((shard) => [shard.name, runJob(shard)]));
  assert.deepEqual(outputsOf(shards, ran), { mac_1: '1' });
  assert.deepEqual(secondOf(planned, outputsOf(shards, ran)), []);
});

test('a first try without a machine is made again, and every row comes from the second', (t) => {
  const { plan, runJob, jobs, report } = bed(t);
  const planned = plan();
  const shards = JSON.parse(planned.pages);
  const ran = { 'pages 1': runJob(shards.find((shard) => shard.name === 'pages 1')) };
  const again = secondOf(planned, outputsOf(shards, ran));
  assert.deepEqual(again.map((shard) => shard.name), ['mac 1, second try']);
  assert.equal(again[0].ids, shards.find((shard) => shard.name === 'mac 1').ids);
  runJob(again[0], late.env.OUT);
  jobs(job('mac 1', 15));
  const { status, said } = report('success');
  assert.equal(status, 0, said);
  assert.match(said, /3 passed, 0 passed on rerun, 0 failed, 0 not run/);
  for (const row of ROWS) assert.match(said, new RegExp(`\\| ${row} \\| webkit \\| ✅ pass \\| \\d+ \\| GitHub had no mac free for 15 minutes; ran at the second try \\|`));
  assert.match(said, /\| plain \| webkit \| ✅ pass \| \d+ \| {2}\|/);
});

test('two tries without a machine are told as not run, and the end is red', (t) => {
  const { dir, plan, runJob, jobs, report } = bed(t);
  runJob(JSON.parse(plan().pages).find((shard) => shard.name === 'pages 1'));
  jobs(job('mac 1', 15), job('mac 1, second try', 16));
  const { status, said } = report('cancelled');
  assert.equal(status, 1, said);
  assert.match(said, /1 passed, 0 passed on rerun, 0 failed, 2 not run/);
  for (const row of ROWS) assert.match(said, new RegExp(`\\| ${row} \\| webkit \\| 🚧 not run \\|  \\| mac 1: GitHub had no mac free for 15 minutes; mac 1, second try: GitHub had no mac free for 16 minutes \\|`));
  assert.deepEqual(readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n'), ['api repos/o/r/actions/runs/5/jobs?per_page=100']);
});

test('a second try that fails turns the run red', (t) => {
  const { dir, jobs, report } = bed(t);
  const write = (path, id, result) => writeFileSync(join(dir, 'browser-results', path), JSON.stringify({ id, result, tries: [{ seconds: 3, said: ['FAIL  it breaks'] }] }));
  mkdirSync(join(dir, 'browser-results/second'));
  write('plain-webkit.json', 'plain-webkit', 'pass');
  write('second/fonts-webkit.json', 'fonts-webkit', 'fail');
  write('second/video-webkit.json', 'video-webkit', 'pass');
  jobs(job('mac 1', 15));
  const { status, said } = report('failure');
  assert.equal(status, 1);
  assert.match(said, /2 passed, 0 passed on rerun, 1 failed, 0 not run/);
  assert.match(said, /\| fonts \| webkit \| ❌ fail \| 3 \| GitHub had no mac free for 15 minutes; ran at the second try \|/);
});

test('a result of the first try is never replaced', (t) => {
  const { dir, report } = bed(t);
  const write = (path, id, result) => writeFileSync(join(dir, 'browser-results', path), JSON.stringify({ id, result, tries: [{ seconds: 3, said: [] }] }));
  mkdirSync(join(dir, 'browser-results/second'));
  for (const script of ['plain', ...ROWS]) write(`${script}-webkit.json`, `${script}-webkit`, script === 'fonts' ? 'fail' : 'pass');
  for (const script of ROWS) write(`second/${script}-webkit.json`, `${script}-webkit`, 'pass');
  const { status, said } = report('success');
  assert.equal(status, 1);
  assert.match(said, /2 passed, 0 passed on rerun, 1 failed, 0 not run/);
  assert.doesNotMatch(said, /second try/);
});

test('a machine that broke before the scripts is told as that, not as no machine', (t) => {
  const { dir, node, jobs, report } = bed(t);
  assert.equal(node('why.mjs', { SHARD: 'mac 1', STEPS: '{"browsers":{"outcome":"failure"}}' }).status, 0);
  assert.equal(node('why.mjs', { SHARD: 'mac 1, second try', OUT: late.env?.OUT, STEPS: '{"install":{"outcome":"failure"}}' }).status, 0);
  jobs();
  const { said } = report('failure');
  assert.match(said, /\| fonts \| webkit \| 🚧 not run \|  \| mac 1: the browsers did not install; mac 1, second try: the scripts' packages did not install \|/);
  assert.throws(() => readFileSync(join(dir, 'asked')));
});

test('when github does not say why, the row says both reasons', (t) => {
  const { report } = bed(t);
  const { status, said } = report('skipped');
  assert.equal(status, 1);
  assert.match(said, /mac 1: GitHub had no mac free, or the job stopped before it \|/);
});

test('of two mac jobs only the one without results is made again', (t) => {
  const { plan, runJob } = bed(t, { shards: 2 });
  const planned = plan();
  const shards = JSON.parse(planned.pages);
  const macs = shards.filter((shard) => shard.pool === 'mac');
  assert.deepEqual(macs.map((shard) => shard.name), ['mac 1', 'mac 2']);
  const names = (...ran) => secondOf(planned, outputsOf(shards, Object.fromEntries(ran.map((name) => [name, runJob(macs.find((shard) => shard.name === name))])))).map((shard) => shard.name);
  assert.deepEqual(names(), ['mac 1, second try', 'mac 2, second try']);
  assert.deepEqual(names('mac 1'), ['mac 2, second try']);
  assert.deepEqual(names('mac 2'), ['mac 1, second try']);
  assert.deepEqual(names('mac 1', 'mac 2'), []);
});

test('a script that needs intel is made again on intel, apart from the others', (t) => {
  const { plan, runJob, jobs, report } = bed(t, { intel: ['video'] });
  const planned = plan();
  const again = secondOf(planned, {});
  assert.deepEqual(again.map(({ name, runner, ids }) => [name, runner, ids]), [
    ['mac 1, second try', 'macos-15', 'fonts-webkit'],
    ['mac 1, second try on intel', 'macos-15-intel', 'video-webkit']
  ]);
  assert.deepEqual(outputsOf(again, { 'mac 1, second try': { results: 'yes' } }), {});
  runJob(JSON.parse(planned.pages).find((shard) => shard.name === 'pages 1'));
  runJob(again[0], late.env.OUT);
  jobs(job('mac 1', 15), job('mac 1, second try on intel', 16));
  const { status, said } = report('cancelled');
  assert.equal(status, 1, said);
  assert.match(said, /2 passed, 0 passed on rerun, 0 failed, 1 not run/);
  assert.match(said, /\| video \| webkit \| 🚧 not run \|  \| mac 1: GitHub had no mac free for 15 minutes; mac 1, second try on intel: GitHub had no mac free for 16 minutes \|/);
  runJob(again[1], late.env.OUT);
  assert.equal(report('success').status, 0);
});

test('no second try without a page or without a mac script', (t) => {
  const { plan, node } = bed(t);
  assert.deepEqual(secondOf(plan(), {}, 'failure'), []);
  assert.deepEqual(secondOf(plan(), {}, 'skipped'), []);
  const { said } = node('plan.mjs', { SCRIPTS: 'plain' });
  assert.deepEqual(secondOf({ second: /^second=(.*)$/m.exec(said)?.[1] }, {}), []);
});

test('the second try waits for the pages, asks for the other mac and keeps its results apart', () => {
  assert.deepEqual(late.needs, ['plan', 'frontend', 'pages']);
  assert.deepEqual([valueOf(pages['runs-on'], { matrix: { shard: { pool: 'mac' } } }), valueOf(late['runs-on'], { matrix: { shard: { runner: 'macos-15' } } })], ['macos-15-intel', 'macos-15']);
  assert.equal(late.env.OUT, 'browser-results/second');
  assert.deepEqual(late.steps, pages.steps);
  assert.ok(flow.jobs.report.needs.includes('mac-again'));
});

test('every mac job of the plan can say that it ran', () => {
  const macs = shardsOf('mac', /(?:)/).map((shard) => shard.name.replace(' ', '_'));
  for (const name of macs) assert.ok(pages.outputs?.[name], name);
});

test('macs of two kinds do not share a browser cache', () => {
  for (const { steps } of [pages, flow.jobs.stack]) assert.match(steps.find((step) => step.with?.key?.startsWith('playwright-')).with.key, /runner\.arch/);
});
