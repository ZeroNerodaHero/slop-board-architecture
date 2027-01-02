import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FLOW = '.github/workflows/frontend-check.yml';
const { jobs } = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.parse_file(ARGV[0]).to_ruby)', ROOT + FLOW], { encoding: 'utf8' }));
const { test: script } = JSON.parse(readFileSync(`${ROOT}frontend/package.json`, 'utf8')).scripts;
const tracked = execFileSync('git', ['ls-files', '-z', 'frontend'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter((path) => /[.\-_](tests?|spec)\.\w+$/i.test(path));
const names = tracked.map((path) => path.slice('frontend/'.length));

const splits = Object.entries(jobs).filter(([, job]) => job.strategy?.matrix?.part);
const [name, job] = splits[0] ?? [];
const parts = job?.strategy.matrix.part ?? [];
const lists = Object.values(jobs).flatMap((one) => one.steps).filter((step) => /\bnpm (run(-script)? )?t(e?st)?\b|\btests\//.test(step.run ?? ''));

function filled(text, values) {
  const out = text.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (all, key) => values[key] ?? all);
  assert.ok(!out.includes('${{'), `this check does not know a value in: ${out}`);
  return out;
}

function shell(step, values, cwd) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  for (const [key, value] of Object.entries(step.env ?? {})) env[key] = filled(String(value), values);
  if (cwd) env.NODE_OPTIONS = '--test-isolation=none';
  return spawnSync('bash', ['-e', '-c', filled(step.run, values)], { cwd, env, encoding: 'utf8', timeout: 60_000 });
}

function bed(t, files, textOf) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'frontend-parts-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: script } }));
  for (const file of files) writeFileSync(join(dir, file), textOf(file));
  return { dir, run: (part) => shell(lists[0], { 'matrix.part': part, 'strategy.job-total': parts.length }, dir) };
}

function ranBy(t, files) {
  const { dir, run } = bed(t, files, (file) => `import { appendFileSync } from 'node:fs';\nappendFileSync('ran', ${JSON.stringify(`${file}\n`)});\n`);
  return parts.map((part) => {
    writeFileSync(join(dir, 'ran'), '');
    const { status, stdout, stderr } = run(part);
    assert.equal(status, 0, stdout + stderr);
    return readFileSync(join(dir, 'ran'), 'utf8').split('\n').filter(Boolean);
  });
}

test('the unit tests are split over several machines, in one step', () => {
  assert.equal(splits.length, 1, `${FLOW} has no job with a list of parts, so one machine runs every test file`);
  assert.ok(parts.length > 1);
  assert.deepEqual(parts, parts.map((_, i) => i + 1));
  assert.deepEqual(Object.keys(job.strategy.matrix), ['part']);
  assert.equal(job.strategy['fail-fast'], false);
  assert.equal(lists.length, 1, lists.map((step) => step.run).join('\n'));
  assert.ok(job.steps.some((step) => step.run === lists[0].run && !step.if));
});

test('the parts together run every test file once, also one added later', (t) => {
  assert.ok(names.length > parts.length);
  for (const added of [[], ['tests/0-added.test.ts'], ['tests/middle-added.test.ts', 'tests/zz-added.test.ts']]) {
    const files = [...names, ...added];
    const ran = ranBy(t, files);
    assert.deepEqual(ran.flat().sort(), [...files].sort());
    const sizes = ran.map((part) => part.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, sizes.join(' '));
  }
});

test('a red test makes its part red, and nothing hides that', (t) => {
  const { run } = bed(t, parts.map((part) => `tests/${part}.test.ts`), () => "import test from 'node:test';\ntest('red', () => { throw new Error('red'); });\n");
  for (const part of parts) assert.ok(run(part).status > 0, `part ${part} is green with a red test`);
  assert.deepEqual(Object.keys(lists[0]).sort(), ['env', 'run']);
  assert.deepEqual(Object.keys(jobs.test.steps[0]), ['run']);
  assert.equal(job.if, undefined);
  assert.equal(job.defaults.run['working-directory'], 'frontend');
  for (const one of Object.values(jobs)) for (const part of [one, ...one.steps]) assert.equal(part['continue-on-error'], undefined);
  assert.equal(job.steps.filter((step) => step.run === 'node --test ../test/ci/frontend-parts.test.mjs').length, 1);
});

test('the check called test is green only when every part is', () => {
  const end = jobs.test;
  assert.ok(end && !end.strategy && !end.name);
  assert.deepEqual([end.needs].flat().sort(), Object.keys(jobs).filter((one) => one !== 'test').sort());
  assert.equal(end.if, '${{ !cancelled() }}');
  assert.equal(end.steps.length, 1);
  for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
    const { status } = shell(end.steps[0], { [`needs.${name}.result`]: result });
    assert.equal(status === 0, result === 'success', `${result || 'no result'}: ${status}`);
  }
});

test('what is not split runs in one part, and every job has a limit', () => {
  for (const step of job.steps.filter((one) => one.if)) assert.match(step.if, /(^|&& )matrix\.part == 1$/);
  for (const one of Object.values(jobs)) assert.ok(one['timeout-minutes'] > 0);
});
