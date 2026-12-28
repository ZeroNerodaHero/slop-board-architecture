import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TESTS = fileURLToPath(new URL('..', import.meta.url));
export const list = JSON.parse(readFileSync(new URL('./scripts.json', import.meta.url), 'utf8'));

export const poolOf = (run, engine) => (run.on === 'build' || run.on === 'dev' ? (run.mac?.includes(engine) ? 'mac' : run.pool || 'pages') : run.on);
const known = new Set([...list.runs.map((run) => run.script), ...Object.keys(list.helpers), ...Object.keys(list.skipped)]);
const unlisted = readdirSync(TESTS)
  .filter((file) => file.endsWith('.js') && !known.has(file.slice(0, -3)))
  .map((file) => ({ script: file.slice(0, -3), on: 'build', engines: ['chromium', 'webkit'], seconds: 120, unlisted: true }));

export const tasks = [...list.runs, ...unlisted].flatMap((run) =>
  run.engines.map((engine) => ({ ...run, seconds: run.seconds?.[engine] ?? run.seconds, engine, pool: poolOf(run, engine), intel: Boolean(run.intel?.includes(engine)), id: [run.script, engine, run.variant].filter(Boolean).join(' ').replaceAll(' ', '-') }))
);

export const ROOM = list.job.minutes * 60 - list.job.start - list.job.spare;

export function needOf(mine) {
  const lanes = Array(list.lanes[mine[0]?.pool] || 1).fill(0);
  const twice = new Set([...mine].sort((a, b) => b.seconds - a.seconds).slice(0, 2));
  for (const task of mine) {
    const free = lanes.indexOf(Math.min(...lanes));
    lanes[free] += task.seconds * (twice.has(task) ? 2 : 1);
  }
  return Math.max(...lanes);
}

function split(mine, jobs) {
  const shards = Array.from({ length: jobs }, () => []);
  for (const task of mine) {
    const needs = shards.map((shard) => needOf([...shard, task]));
    const least = Math.min(...needs);
    shards
      .filter((_, i) => needs[i] === least)
      .reduce((a, b) => (b.length < a.length ? b : a))
      .push(task);
  }
  return shards;
}

export function shardsOf(pool, only) {
  const mine = tasks.filter((task) => task.pool === pool && only.test(task.id)).sort((a, b) => b.seconds - a.seconds);
  const long = mine.find((task) => !(needOf([task]) <= ROOM));
  if (long) throw new Error(`${long.id} is planned at ${long.seconds} s, and a job has no room for its second try (${ROOM} s for both)`);
  let jobs = Math.min(list.shards[pool], mine.length);
  let shards = split(mine, jobs);
  while (shards.some((shard) => needOf(shard) > ROOM)) shards = split(mine, ++jobs);
  return shards.map((shard, i) => ({ name: `${pool} ${i + 1}`, pool, ids: shard.map((task) => task.id).join(' ') }));
}

export const lateName = (name, task) => `${name}, second try${task.intel ? ' on intel' : ''}`;

const again = (shard) => {
  const mine = shard.ids.split(' ').map((id) => tasks.find((task) => task.id === id));
  return [mine.filter((task) => !task.intel), mine.filter((task) => task.intel)]
    .filter((part) => part.length)
    .map((part) => ({ ...shard, name: lateName(shard.name, part[0]), runner: part[0].intel ? 'macos-15-intel' : 'macos-15', ids: part.map((task) => task.id).join(' ') }));
};

export function secondTries(macs) {
  const left = {};
  for (let ran = 0; ran < 2 ** macs.length - 1; ran++) {
    const did = macs.map((_, i) => Boolean(ran & (2 ** i)));
    left['ran' + did.map((yes, i) => (yes ? i + 1 : '')).join('')] = macs.filter((_, i) => !did[i]).flatMap(again);
  }
  return left;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = new RegExp(process.env.SCRIPTS || '');
  if (!tasks.some((task) => only.test(task.id))) {
    console.log(`::error::no script fits the pattern "${process.env.SCRIPTS}"`);
    process.exit(1);
  }
  const pages = ['mac', 'monitor', 'pages'].flatMap((pool) => shardsOf(pool, only));
  const stack = ['stack', 'shield'].flatMap((pool) => shardsOf(pool, only));
  for (const shard of [...pages, ...stack]) {
    const mine = shard.ids.split(' ').map((id) => tasks.find((task) => task.id === id));
    console.log(`${shard.name}: ${mine.length} scripts, ${mine.reduce((sum, task) => sum + task.seconds, 0)} s, ${needOf(mine)} of ${ROOM} s with a second try of the two longest`);
  }
  const out = `pages=${JSON.stringify(pages)}\nstack=${JSON.stringify(stack)}\nsecond=${JSON.stringify(secondTries(pages.filter((shard) => shard.pool === 'mac')))}\n`;
  console.log(out);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, out);
}
