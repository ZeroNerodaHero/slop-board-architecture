import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { list, tasks } from './plan.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const OUT = process.env.OUT || join(REPO, 'browser-results');
const LIMIT = 14 * 60 * 1000;
const ENDS = process.env.JOB_STARTED ? (Number(process.env.JOB_STARTED) + list.job.minutes * 60 - list.job.closing) * 1000 : Infinity;
const URLS = { build: 'http://localhost:5173', dev: 'http://localhost:5174', stack: 'https://127.0.0.1', shield: 'https://127.0.0.1' };

mkdirSync(OUT, { recursive: true });

const onStack = (task) => task.on === 'stack' || task.on === 'shield';

function envOf(task) {
  const env = { ...process.env, BASE_URL: URLS[task.on], ...task.env };
  if (task.engine === 'chromium' || task.engine === 'webkit') env.ENGINE = task.engine;
  if (task.engine === 'webkit') env.WEBKIT = '1';
  if (onStack(task)) env.LOCAL = '1';
  return env;
}

function forgetLimits() {
  execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'sh', '-c', "redis-cli --scan --pattern 'rl:*' | xargs -r redis-cli del"], { cwd: REPO, stdio: 'ignore' });
}

function attempt(task, n) {
  if (onStack(task)) forgetLimits();
  return new Promise((done) => {
    const start = Date.now();
    const limit = Math.min(LIMIT, Math.max(0, ENDS - start));
    const log = createWriteStream(join(OUT, `${task.id}-${n}.log`));
    const child = spawn('node', [`test/${task.script}.js`], { cwd: REPO, env: envOf(task), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    let late = false;
    const take = (chunk) => {
      text += chunk;
      log.write(chunk);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => {
      late = true;
      process.kill(-child.pid, 'SIGKILL');
    }, limit);
    child.on('close', (code) => {
      clearTimeout(timer);
      log.end();
      const lines = text.split('\n');
      const said = lines.flatMap((line, i) => (/^\s*(FAIL|not ok|✗)/.test(line) ? [`${line.trim()} ${/^\s{4,}\S/.test(lines[i + 1] || '') ? lines[i + 1].trim() : ''}`.trim()] : []));
      if (late) said.unshift(`stopped after ${LIMIT / 60000} minutes`);
      if (code !== 0 && !said.length) said.push(...lines.filter((line) => line.trim()).slice(-3));
      const notes = lines.flatMap((line) => /^NOTE\s+(.+)/.exec(line)?.[1] ?? []);
      const checks = lines.filter((line) => /^\s*(PASS|ok)\b/.test(line)).length;
      if (code === 0 && !checks) said.push('it ended well but no check in it ran');
      done({ text, cut: late && limit < LIMIT, ok: code === 0 && checks > 0, seconds: Math.round((Date.now() - start) / 1000), notes, said: said.slice(0, 40).map((line) => line.slice(0, 400)) });
    });
  });
}

const ids = (process.env.IDS || '').split(' ').filter(Boolean);
const lanes = list.lanes[tasks.find((one) => one.id === ids[0])?.pool] || 1;
let failed = 0;

async function next() {
  while (ids.length) {
    const id = ids.shift();
    const task = tasks.find((one) => one.id === id);
    const tries = [];
    const timeFor = (seconds) => Date.now() + seconds * 1000 <= ENDS;
    let stopped = false;
    let why = 'its job had no time left for it';
    if (timeFor(task.seconds)) {
      writeFileSync(join(OUT, `${id}.started`), '');
      while (tries.length < 2 && !tries.at(-1)?.ok && timeFor(Math.max(task.seconds, tries.at(-1)?.seconds ?? 0))) {
        const { text, cut, ...one } = await attempt(task, tries.length + 1);
        console.log(`::group::${id}, try ${tries.length + 1}\n${text}\n::endgroup::`);
        if (cut) {
          stopped = true;
          why = "it was stopped while it ran, its job's time was up";
          break;
        }
        tries.push(one);
        console.log(`${id}: ${one.ok ? 'passed' : 'failed'} in ${one.seconds}s`);
      }
    }
    const last = tries.at(-1);
    const result = !last ? 'unrun' : !last.ok ? 'fail' : tries.length > 1 ? 'flaky' : 'pass';
    if (result === 'fail' && tries.length < 2) why = `it failed once, ${stopped ? "and its second try was stopped when its job's time was up" : 'its job had no time for a second try'}`;
    else if (last) why = undefined;
    if (why) console.log(`${id}: ${result === 'unrun' ? 'not run, ' : ''}${why}`);
    if (result === 'fail' || result === 'unrun') failed += 1;
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify({ id, result, why, tries }));
    if (last && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'results=yes\n');
  }
}

await Promise.all(Array.from({ length: lanes }, next));
process.exitCode = failed ? 1 : 0;
