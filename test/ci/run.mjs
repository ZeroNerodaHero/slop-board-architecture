import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { list, tasks } from './plan.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const OUT = process.env.OUT || join(REPO, 'browser-results');
const LIMIT = 14 * 60 * 1000;
const URLS = { build: 'http://localhost:5173', dev: 'http://localhost:5174', stack: 'https://127.0.0.1', shield: 'https://127.0.0.1' };

mkdirSync(OUT, { recursive: true });

const onStack = (task) => task.on === 'stack' || task.on === 'shield';

function envOf(task) {
  const env = { ...process.env, BASE_URL: URLS[task.on], BROWSER_CHANNEL: 'chromium', ...task.env };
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
    }, LIMIT);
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
      done({ text, ok: code === 0 && checks > 0, seconds: Math.round((Date.now() - start) / 1000), notes, said: said.slice(0, 40).map((line) => line.slice(0, 400)) });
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
    writeFileSync(join(OUT, `${id}.started`), '');
    while (tries.length < 2 && !tries.at(-1)?.ok) {
      const { text, ...one } = await attempt(task, tries.length + 1);
      tries.push(one);
      console.log(`::group::${id}, try ${tries.length}\n${text}\n::endgroup::`);
      console.log(`${id}: ${one.ok ? 'passed' : 'failed'} in ${one.seconds}s`);
    }
    const result = !tries.at(-1).ok ? 'fail' : tries.length > 1 ? 'flaky' : 'pass';
    if (result === 'fail') failed += 1;
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify({ id, result, tries }));
  }
}

await Promise.all(Array.from({ length: lanes }, next));
process.exitCode = failed ? 1 : 0;
