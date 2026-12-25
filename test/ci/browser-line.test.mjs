import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const FLOW = fileURLToPath(new URL('../../.github/workflows/browser-scripts.yml', import.meta.url));
const flow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.parse_file(ARGV[0]).to_ruby)', FLOW], { encoding: 'utf8' }));

const valueOf = (value, github) => {
  const inner = /^\$\{\{(.*)\}\}$/s.exec(String(value ?? '').trim());
  return inner ? new Function('github', `return ${inner[1]}`)(github) : value;
};
const lineOf = (github) => {
  const { group, queue = 'single', 'cancel-in-progress': cut = false } = flow.concurrency;
  return { group: valueOf(group, github), queue: valueOf(queue, github), cut: valueOf(cut, github) };
};

const merge = (name) => ({ name, event_name: 'push', ref: 'refs/heads/main', run_attempt: '1' });
const again = (name) => ({ ...merge(name), run_attempt: '2' });
const hand = (name, branch = 'fix/a') => ({ name, event_name: 'workflow_dispatch', ref: `refs/heads/${branch}`, run_attempt: '1' });

function arrive(...runs) {
  const lines = {};
  const dropped = [];
  for (const run of runs) {
    const { group, queue, cut } = lineOf(run);
    const line = (lines[group] ??= { running: null, waiting: [] });
    if (cut) dropped.push(...line.waiting.splice(0), ...(line.running ? [line.running] : []));
    if (cut || !line.running) {
      line.running = run.name;
      continue;
    }
    if (queue === 'max') {
      (line.waiting.length < 100 ? line.waiting : dropped).push(run.name);
    } else {
      dropped.push(...line.waiting.splice(0));
      line.waiting.push(run.name);
    }
  }
  return { running: Object.values(lines).map((line) => line.running), waiting: Object.values(lines).flatMap((line) => line.waiting), dropped };
}

test('of the merges that wait, only the newest is kept, and the run in progress goes on', () => {
  assert.deepEqual(arrive(merge('one'), merge('two'), merge('three'), merge('four')), { running: ['one'], waiting: ['four'], dropped: ['two', 'three'] });
});

test('runs started by hand on a branch are dropped by nothing', () => {
  const got = arrive(hand('a'), merge('one'), hand('b', 'fix/b'), merge('two'), hand('c'), merge('three'), hand('d', 'fix/d'));
  assert.deepEqual(got, { running: ['a', 'one'], waiting: ['b', 'c', 'd', 'three'], dropped: ['two'] });
});

test('a run started by hand on main and a re-run never take the place of the newest merge', () => {
  const got = arrive(merge('one'), merge('two'), hand('by hand', 'main'), again('old'));
  assert.deepEqual(got, { running: ['one', 'by hand'], waiting: ['two', 'old'], dropped: [] });
});

test('there are two lines, and a run holds five machines at most', () => {
  const kinds = [merge('a'), again('b'), hand('c'), hand('d', 'main'), hand('e', 'fix/e')];
  assert.deepEqual([...new Set(kinds.map((run) => lineOf(run).group))], ['browser-scripts-main', 'browser-scripts']);
  assert.equal(flow.jobs.pages.strategy['max-parallel'] + flow.jobs.stack.strategy['max-parallel'], 5);
});

test('the newest merge is looked for unless this run is known to be it', () => {
  const starts = (event_name, newest, stopped = false) => new Function('github', 'needs', 'cancelled', `return ${/^\$\{\{(.*)\}\}$/.exec(flow.jobs['passed-over'].if)[1]}`)({ event_name }, { plan: { outputs: { newest } } }, () => stopped);
  assert.deepEqual([starts('push', 'no'), starts('push', ''), starts('push', 'yes'), starts('workflow_dispatch', ''), starts('push', 'no', true)], [true, true, false, false, false]);
});

test('main that cannot be read once is read again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'browser-line-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const fake = (name, body) => (writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`), chmodSync(join(dir, name), 0o755));
  fake('sleep', ':');
  const newest = (git, sha) => {
    fake('git', git);
    for (const file of ['asked', 'out', 'summary']) writeFileSync(join(dir, file), '');
    const got = spawnSync('bash', ['-e', '-c', flow.jobs.plan.steps.find((step) => step.id === 'newest').run], {
      env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha, GITHUB_OUTPUT: join(dir, 'out'), GITHUB_STEP_SUMMARY: join(dir, 'summary') }
    });
    assert.equal(got.status, 0, String(got.stderr));
    return readFileSync(join(dir, 'out'), 'utf8').trim();
  };
  const second = `echo >> "${dir}/asked"; [ "$(wc -l < "${dir}/asked")" -gt 1 ] || exit 128; printf 'bbb\\trefs/heads/main\\n'`;
  assert.equal(newest(second, 'aaa'), 'newest=no');
  assert.equal(newest(second, 'bbb'), 'newest=yes');
  assert.equal(newest('exit 128', 'aaa'), 'newest=yes');
});
