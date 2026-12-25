import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
