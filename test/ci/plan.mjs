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
  run.engines.map((engine) => ({ ...run, engine, pool: poolOf(run, engine), id: [run.script, engine, run.variant].filter(Boolean).join(' ').replaceAll(' ', '-') }))
);

export function shardsOf(pool, only) {
  const mine = tasks.filter((task) => task.pool === pool && only.test(task.id)).sort((a, b) => b.seconds - a.seconds);
  const shards = Array.from({ length: Math.min(list.shards[pool], mine.length) }, () => ({ seconds: 0, ids: [] }));
  for (const task of mine) {
    const least = shards.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    least.seconds += task.seconds;
    least.ids.push(task.id);
  }
  return shards.map((shard, i) => ({ name: `${pool} ${i + 1}`, pool, ids: shard.ids.join(' ') }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = new RegExp(process.env.SCRIPTS || '');
  if (!tasks.some((task) => only.test(task.id))) {
    console.log(`::error::no script fits the pattern "${process.env.SCRIPTS}"`);
    process.exit(1);
  }
  const pages = ['mac', 'monitor', 'pages'].flatMap((pool) => shardsOf(pool, only));
  const stack = ['stack', 'shield'].flatMap((pool) => shardsOf(pool, only));
  const out = `pages=${JSON.stringify(pages)}\nstack=${JSON.stringify(stack)}\n`;
  console.log(out);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, out);
}
