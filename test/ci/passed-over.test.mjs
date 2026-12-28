import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { passOver } from './passed-over.mjs';

const HEAD = 'b'.repeat(40);
const run = (id, status, conclusion = null) => ({ id, status, conclusion });

async function pass({ runs, head = () => HEAD, rerun = () => {}, cancel = () => {}, reported = () => false }) {
  const calls = [];
  const said = [];
  let waited = 0;
  let asked = 0;
  const github = {
    head: async () => head(asked),
    runs: async () => runs(asked++),
    reported: async (id) => reported(id),
    rerun: async (id) => (calls.push(`rerun ${id}`), rerun(calls.length)),
    cancel: async (id) => (calls.push(`cancel ${id}`), cancel())
  };
  const failed = await passOver({ github, own: 'own', wait: async (ms) => void (waited += ms), say: (line) => said.push(line) });
  return { calls, said, waited, failed };
}

test('a newest merge that waits, runs or is done is left alone, and this run ends', async () => {
  for (const newest of [run('b', 'pending'), run('b', 'queued'), run('b', 'in_progress'), run('b', 'completed', 'success'), run('b', 'completed', 'failure')]) {
    const got = await pass({ runs: () => [newest] });
    assert.deepEqual([got.calls, got.said], [['cancel own'], ['The run for bbbbbbb covers this one.']]);
  }
});

test('a newest merge that was dropped is started again before this run ends', async () => {
  const got = await pass({ runs: () => [run('b', 'completed', 'cancelled')] });
  assert.deepEqual(got.calls, ['rerun b', 'cancel own']);
  assert.match(got.said[0], /The run for bbbbbbb was dropped/);
});

test('a newest merge whose first mac was cancelled but whose report is good is not started again', async () => {
  const got = await pass({ runs: () => [run('b', 'completed', 'cancelled')], reported: (id) => id === 'b' });
  assert.deepEqual([got.calls, got.said], [['cancel own'], ['The run for bbbbbbb covers this one.']]);
});

test('a newest merge whose run is not there yet is waited for', async () => {
  const got = await pass({ runs: (n) => (n < 3 ? [] : [run('b', 'pending')]) });
  assert.deepEqual(got.calls, ['cancel own']);
});

test('with no run for the newest merge this run fails and says so', async () => {
  const got = await pass({ runs: () => [] });
  assert.deepEqual(got.calls, []);
  assert.match(got.failed, /not covered: there is no run for bbbbbbb/);
  assert.deepEqual(got.said, ['Not covered: there is no run for bbbbbbb, the newest commit on main. Run this again.']);
  assert.ok(got.waited < 120_000);
});

test('an answer or a restart that fails is tried again, then the run fails', async () => {
  const once = await pass({ runs: () => [run('b', 'completed', 'cancelled')], rerun: (n) => { if (n < 2) throw new Error('502'); } });
  assert.deepEqual(once.calls, ['rerun b', 'rerun b', 'cancel own']);
  const never = await pass({ runs: () => { throw new Error('502'); } });
  assert.deepEqual(never.calls, []);
  assert.match(never.failed, /not covered: 502/);
});

test('the run of the newest merge itself is not passed over', async () => {
  const got = await pass({ runs: () => [run('own', 'in_progress')] });
  assert.deepEqual(got.calls, []);
  assert.match(got.failed, /this is the run for bbbbbbb/);
});

test('a cancel that does not work turns the run red', async () => {
  const got = await pass({ runs: () => [run('b', 'pending')], cancel: () => { throw new Error('no'); } });
  assert.match(got.failed, /could not be cancelled/);
});

test('what it asks github for', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'passed-over-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
echo "$*" >> "${dir}/calls"
case "$*" in
  *commits/main*) echo ${HEAD} ;;
  *head_sha=${HEAD}*) echo '[{"id":"7","status":"completed","conclusion":"cancelled"}]' ;;
  *runs/7/jobs*) echo 0 ;;
  "run cancel"*) kill -9 $PPID ;;
esac
`);
  chmodSync(join(dir, 'gh'), 0o755);
  const got = spawnSync(process.execPath, [fileURLToPath(new URL('./passed-over.mjs', import.meta.url))], {
    env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '5', GITHUB_STEP_SUMMARY: join(dir, 'summary') }
  });
  assert.equal(got.signal, 'SIGKILL');
  const calls = readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
  assert.match(calls[1], /^api repos\/o\/r\/actions\/workflows\/browser-scripts\.yml\/runs\?event=push&branch=main&head_sha=b{40} /);
  assert.match(calls[2], /^api repos\/o\/r\/actions\/runs\/7\/jobs\?per_page=100 /);
  assert.deepEqual(calls.slice(3), ['run rerun 7 --repo o/r', 'run cancel 5 --repo o/r']);
  assert.match(readFileSync(join(dir, 'summary'), 'utf8'), /started again/);
});
