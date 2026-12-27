import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./browsers.sh', import.meta.url));
const FIRST = 'npx playwright install-deps chromium webkit';
const LAST = 'npx playwright install chromium webkit';

const STANDINS = {
  uname: 'echo Linux',
  sudo: 'case "$1" in env) shift 2; exec "$@" ;; dpkg) exec "$@" ;; esac',
  timeout: 'shift 3; exec "$@"',
  sleep: 'echo $(($(/bin/cat "$STATE/clock") + $1)) > "$STATE/clock"',
  npx: `echo "npx $*" >> "$STATE/calls"
[ "$2" = install-deps ] || exit 0
[ ! -e "$STATE/stopped" ] || exit 0
: > "$STATE/stopped"
exit 124`,
  dpkg: `now="$(/bin/cat "$STATE/clock")"
if [ "$now" -lt "$HELD" ]; then
  echo "dpkg: error: dpkg $LOCK lock was locked by another process with pid 3210" >&2
  exit 2
fi
if [ -n "$BROKEN" ]; then
  echo "dpkg: error processing package libnice10 (--configure):" >&2
  exit 1
fi
echo "dpkg $*" >> "$STATE/calls"`
};

function install({ held = 0, lock = 'database', broken = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'browsers-'));
  try {
    mkdirSync(join(dir, 'bin'));
    for (const [name, body] of Object.entries(STANDINS)) writeFileSync(join(dir, 'bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    writeFileSync(join(dir, 'clock'), '0\n');
    writeFileSync(join(dir, 'calls'), '');
    const env = { PATH: `${join(dir, 'bin')}:/usr/bin:/bin`, STATE: dir, HELD: String(held), LOCK: lock, BROKEN: broken };
    const { status, error, stdout, stderr } = spawnSync('/bin/bash', [SCRIPT], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(error, undefined);
    return { status, said: stdout + stderr, waited: Number(readFileSync(join(dir, 'clock'), 'utf8')), calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const lock of ['database', 'frontend']) {
  test(`the second try runs when the stopped install holds the ${lock} lock for 5 s more`, () => {
    const { status, said, waited, calls } = install({ held: 5, lock });
    assert.equal(status, 0, said);
    assert.deepEqual(calls, [FIRST, 'dpkg --configure -a', FIRST, LAST]);
    assert.ok(waited >= 5 && waited <= 8, `waited ${waited} s`);
  });
}

test('nothing is waited for when the lock is free', () => {
  const { status, waited, calls } = install({});
  assert.deepEqual([status, waited, calls], [0, 0, [FIRST, 'dpkg --configure -a', FIRST, LAST]]);
});

test('a lock that is never let go ends the script after a minute, and it says so', () => {
  const { status, said, waited, calls } = install({ held: 1e6 });
  assert.notEqual(status, 0);
  assert.equal(waited, 60);
  assert.deepEqual(calls, [FIRST]);
  assert.match(said, /::error::the stopped install still held the package lock after 60 s/);
});

test('a real dpkg failure ends the script at once, in its own words', () => {
  const { status, said, waited, calls } = install({ broken: 'yes' });
  assert.notEqual(status, 0);
  assert.equal(waited, 0);
  assert.deepEqual(calls, [FIRST]);
  assert.match(said, /error processing package libnice10/);
  assert.match(said, /::error::dpkg could not set up what the stopped install left/);
  assert.doesNotMatch(said, /package lock/);
});

test('a dpkg failure behind the lock is told as that failure', () => {
  const { status, said, waited, calls } = install({ held: 5, broken: 'yes' });
  assert.notEqual(status, 0);
  assert.ok(waited <= 8, `waited ${waited} s`);
  assert.deepEqual(calls, [FIRST]);
  assert.match(said, /::error::dpkg could not set up what the stopped install left/);
});
