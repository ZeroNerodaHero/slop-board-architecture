import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const SCRIPTS = ['broke', 'known', 'never', 'rerun', 'healed', 'fine'];
const BEFORE = { broke: 'pass', known: 'fail', never: 'unrun', rerun: 'flaky', healed: 'fail', fine: 'pass' };
const NOW = { broke: 'fail', known: 'fail', never: 'fail', rerun: 'fail', healed: 'pass', fine: 'pass' };
const PUSH = { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' };
const NEW = /### New red since the last whole run: (\d+|none)/;

const GH = `#!/usr/bin/env node
import { appendFileSync, cpSync, existsSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync('asked', args.join(' ') + '\\n');
const github = JSON.parse(readFileSync('github.json', 'utf8'));
const stop = (why) => (console.error(why), process.exit(1));
if (args[0] === 'run') {
  if (existsSync('artifacts/' + args[2])) cpSync('artifacts/' + args[2], args[args.indexOf('-D') + 1], { recursive: true });
  else stop('no valid artifacts found to download');
  if (github.cut) stop('error downloading results pages 2: unexpected EOF');
} else {
  const { pathname, searchParams } = new URL(args[1], 'https://github.invalid');
  const path = pathname.slice('/repos/o/r/'.length);
  if (github.hangs === path) await new Promise((done) => setTimeout(done, 60_000));
  const answer = path === 'actions/workflows/browser-scripts.yml/runs' ? { workflow_runs: searchParams.get('page') > 1 ? [] : github.runs.filter((run) => !searchParams.get('status') || run.status === searchParams.get('status')) } : github[path];
  if (!answer) stop('gh: Not Found (HTTP 404)');
  if (answer.again && searchParams.get('filter') !== 'all') answer.jobs = answer.again;
  console.log(JSON.stringify(answer));
}
`;

const run = (id, conclusion, minutes, created = '2027-01-02T04:37:01Z') => ({ id, conclusion, status: 'completed', head_sha: `${id}`.repeat(20), html_url: `https://github.invalid/runs/${id}`, created_at: created, updated_at: new Date(Date.parse(created) + minutes * 60_000).toISOString() });
const reported = (conclusion, built = 'success') => ({ jobs: [{ name: 'frontend', conclusion: built }, { name: 'pages 1', conclusion: 'success' }, { name: 'report', conclusion }] });

function bed(t, github = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'new-reds-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'test/ci'), { recursive: true });
  mkdirSync(join(dir, 'tmp'));
  for (const file of ['plan.mjs', 'report.mjs']) copyFileSync(at(file), join(dir, 'test/ci', file));
  writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
  const runs = SCRIPTS.map((script) => ({ script, on: 'build', engines: ['webkit'], seconds: 5 }));
  writeFileSync(join(dir, 'test/ci/scripts.json'), JSON.stringify({ shards: { pages: 1 }, job: { minutes: 40, start: 150, spare: 180, closing: 90 }, lanes: {}, helpers: {}, skipped: {}, runs }));
  writeFileSync(join(dir, 'gh'), GH);
  chmodSync(join(dir, 'gh'), 0o755);
  const answers = {
    runs: [run(53, 'failure', 180)],
    'actions/runs/99': { created_at: '2027-01-02T07:37:19Z' },
    'actions/runs/53/jobs': reported('failure'),
    [`compare/${'53'.repeat(20)}...${'99'.repeat(20)}`]: { total_commits: 2, commits: [{ sha: 'a'.repeat(40), commit: { message: 'groups: one <b> thing (#1)\n\nmore' } }, { sha: 'b'.repeat(40), commit: { message: 'home: another (#2)' } }] },
    ...github
  };
  writeFileSync(join(dir, 'github.json'), JSON.stringify(answers));
  const put = (folder, results) => {
    mkdirSync(join(dir, folder), { recursive: true });
    for (const [script, result] of Object.entries(results)) writeFileSync(join(dir, folder, `${script}-webkit.json`), JSON.stringify({ id: `${script}-webkit`, result, tries: [{ seconds: 3, said: [] }] }));
  };
  const before = (results, id = 53, job = 'results pages 1') => put(`artifacts/${id}/${job}`, results);
  const report = (env = PUSH) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['test/ci/report.mjs'], { cwd: dir, encoding: 'utf8', timeout: 50_000, env: { PATH: `${dir}:${process.env.PATH}`, TMPDIR: join(dir, 'tmp'), GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '99', GITHUB_SHA: '99'.repeat(20), ...env } });
    return { status, said: stdout, stderr };
  };
  const asked = () => (existsSync(join(dir, 'asked')) ? readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n') : []);
  put('browser-results', NOW);
  return { dir, put, before, report, asked };
}

const under = (said, title) => {
  const lines = said.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`### ${title}`));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^(#|\||<)/.test(line));
  return rest.slice(0, end).filter((line) => line.startsWith('- ')).map((line) => line.slice(2));
};
const withoutNote = (said) => said.split('\n').filter((line) => !line.startsWith('Not compared with the last whole run')).join('\n').replace(/\n{2,}/g, '\n\n');
const today = (bed) => bed.report({}).said.replace(/\n{2,}/g, '\n\n');

test('only what is red now and was green in the last whole run is named as new, before the known ones', (t) => {
  const { dir, before, report } = bed(t);
  before(BEFORE);
  const { status, said } = report();
  assert.equal(status, 1);
  assert.deepEqual(under(said, 'New red since the last whole run: 2'), ['broke, webkit', 'rerun, webkit']);
  assert.deepEqual(under(said, 'Red in the last whole run too: 1'), ['known, webkit']);
  assert.deepEqual(under(said, 'Red, with no result in the last whole run: 1'), ['never, webkit']);
  assert.deepEqual(readdirSync(join(dir, 'tmp')), []);
  const places = ['### New red', '2 commits between the two runs', '### Red in the last', '### Red, with no', '| Script |'].map((text) => said.indexOf(text));
  assert.deepEqual(places, [...places].sort((a, b) => a - b));
  assert.ok(places.every((place) => place > 0), String(places));
  assert.match(said, /\[the run of 5353535\]\(https:\/\/github\.invalid\/runs\/53\)/);
  assert.match(said, /^- aaaaaaa groups: one &lt;b> thing \(#1\)$/m);
  assert.match(said, /^- bbbbbbb home: another \(#2\)$/m);
});

test('a script that did not run now is neither new nor known', (t) => {
  const { dir, before, report } = bed(t);
  before(BEFORE);
  for (const script of ['broke', 'known']) rmSync(join(dir, 'browser-results', `${script}-webkit.json`));
  const { said } = report();
  assert.deepEqual(under(said, 'New red since the last whole run: 1'), ['rerun, webkit']);
  assert.doesNotMatch(said, /Red in the last whole run too/);
  assert.match(said, /2 not run/);
});

test('a green run stays green and says that nothing is new', (t) => {
  const { before, put, report } = bed(t);
  before(BEFORE);
  put('browser-results', Object.fromEntries(SCRIPTS.map((script) => [script, 'pass'])));
  const { status, said } = report();
  assert.equal(status, 0);
  assert.match(said, /### New red since the last whole run: none/);
});

test('without the older results the report says so and is as it was', (t) => {
  const cases = {
    'no older run': { runs: [] },
    'github refuses': { 'actions/runs/99': undefined },
    'the results are gone': {}
  };
  for (const [name, github] of Object.entries(cases)) {
    const one = bed(t, github);
    for (const [results, end] of [[NOW, 1], [Object.fromEntries(SCRIPTS.map((script) => [script, 'pass'])), 0]]) {
      one.put('browser-results', results);
      const { status, said } = one.report();
      assert.equal(status, end, name);
      assert.match(said, /^Not compared with the last whole run on main: .+/m, name);
      assert.doesNotMatch(said, NEW, name);
      assert.equal(withoutNote(said), today(one), name);
    }
  }
});

test('older results that are all unreadable count as missing', (t) => {
  const one = bed(t);
  one.before(BEFORE);
  for (const script of SCRIPTS) writeFileSync(join(one.dir, `artifacts/53/results pages 1/${script}-webkit.json`), '{"id":"');
  const { status, said } = one.report();
  assert.equal(status, 1);
  assert.match(said, /^Not compared with the last whole run on main: .+/m);
  assert.equal(withoutNote(said), today(one));
});

test('a half set names as new only what it holds as green, and says what is missing', (t) => {
  const { dir, before, report } = bed(t, { cut: true });
  before({ rerun: 'pass', known: 'fail', fine: 'pass', healed: 'pass' });
  writeFileSync(join(dir, 'artifacts/53/results pages 1/fine-webkit.json'), '{"id":"fine-webkit","result":"pa');
  const { status, said } = report();
  assert.equal(status, 1);
  assert.deepEqual(under(said, 'New red since the last whole run: 1'), ['rerun, webkit']);
  assert.deepEqual(under(said, 'Red, with no result in the last whole run: 2'), ['broke, webkit', 'never, webkit']);
  assert.match(said, /3 of 6 scripts have no result there/);
  assert.match(said, /Its results did not all come: .*unexpected EOF/);
  assert.match(said, /\b1 of its results could not be read/);
});

test('runs that were dropped or passed over are not the last whole run, a grey one that reported is', (t) => {
  const { before, report, asked } = bed(t, {
    runs: [run(98, 'cancelled', 2), run(97, 'cancelled', 90), run(96, 'failure', 4), run(95, 'cancelled', 200), run(53, 'failure', 180)],
    'actions/runs/97/jobs': { jobs: [] },
    'actions/runs/96/jobs': reported('skipped'),
    'actions/runs/95/jobs': reported('success'),
    [`compare/${'95'.repeat(20)}...${'99'.repeat(20)}`]: undefined
  });
  before(BEFORE);
  before({ ...BEFORE, broke: 'fail' }, 95);
  const { said } = report();
  assert.deepEqual(under(said, 'New red since the last whole run: 1'), ['rerun, webkit']);
  assert.match(said, /the run of 9595959/);
  assert.match(said, /The commits between the two runs could not be read: .*404/);
  assert.ok(!asked().some((line) => line.includes('runs/98/')));
});

test('a run whose site did not build is not the last whole run', (t) => {
  const { before, report } = bed(t, { runs: [run(54, 'failure', 70), run(53, 'failure', 180)], 'actions/runs/54/jobs': reported('failure', 'failure') });
  before(BEFORE);
  const { said } = report();
  assert.match(said, /the run of 5353535/);
  assert.deepEqual(under(said, 'New red since the last whole run: 2'), ['broke, webkit', 'rerun, webkit']);
});

test('a whole run that is made again, or was stopped while made again, is still the last one', (t) => {
  for (const state of [{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'cancelled' }]) {
    const jobs = { ...reported('failure'), again: [{ name: 'frontend', conclusion: 'success' }, { name: 'report', conclusion: state.conclusion }] };
    const { before, report } = bed(t, { runs: [{ ...run(54, 'failure', 180), ...state }, run(53, 'failure', 180)], 'actions/runs/54/jobs': jobs });
    before(BEFORE);
    before({ ...BEFORE, broke: 'fail' }, 54);
    const { said } = report();
    assert.deepEqual(under(said, 'New red since the last whole run: 1'), ['rerun, webkit'], state.status);
    assert.deepEqual(under(said, 'Red in the last whole run too: 2'), ['broke, webkit', 'known, webkit'], state.status);
  }
});

test('endless commit titles do not make the summary too large for github', (t) => {
  const commits = Array.from({ length: 250 }, () => ({ sha: 'c'.repeat(40), commit: { message: 'x'.repeat(5000) } }));
  const { dir, before, report } = bed(t, { [`compare/${'53'.repeat(20)}...${'99'.repeat(20)}`]: { total_commits: 260, commits } });
  before(BEFORE);
  report({ ...PUSH, GITHUB_STEP_SUMMARY: join(dir, 'summary') });
  const said = readFileSync(join(dir, 'summary'), 'utf8');
  assert.ok(Buffer.byteLength(said) < 2 ** 17, String(Buffer.byteLength(said)));
  assert.match(said, /^- and 10 more$/m);
});

test('a mac script counts by its second try when the first gave nothing', (t) => {
  const { before, report } = bed(t);
  before({ ...BEFORE, broke: 'unrun' });
  before({ broke: 'pass', known: 'pass' }, 53, 'results mac 1, second try/second');
  const { said } = report();
  assert.deepEqual(under(said, 'New red since the last whole run: 2'), ['broke, webkit', 'rerun, webkit']);
  assert.deepEqual(under(said, 'Red in the last whole run too: 1'), ['known, webkit']);
});

test('a github that never answers holds the report up only for its limit', (t) => {
  const one = bed(t, { hangs: 'actions/runs/53/jobs' });
  one.before(BEFORE);
  const { status, said } = one.report({ ...PUSH, LOOK_BACK_SECONDS: '2' });
  assert.equal(status, 1);
  assert.match(said, /^Not compared with the last whole run on main: .+/m);
  assert.equal(withoutNote(said), today(one));
});

test('a run started by hand asks for nothing and is as it was', (t) => {
  const one = bed(t);
  one.before(BEFORE);
  const { status, said } = one.report({ GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main' });
  assert.equal(status, 1);
  assert.equal(said.replace(/\n{2,}/g, '\n\n'), today(one));
  assert.deepEqual(one.asked(), []);
});
