import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const TRIES = 9;

async function covered(github, own) {
  const head = await github.head();
  const runs = await github.runs(head);
  if (runs.some((run) => run.id === own)) throw new Error(`this is the run for ${head.slice(0, 7)}, the newest commit on main`);
  if (!runs.length) throw new Error(`there is no run for ${head.slice(0, 7)}, the newest commit on main`);
  const covers = async (run) => run.status !== 'completed' || run.conclusion !== 'cancelled' || (await github.reported(run.id));
  if ((await Promise.all(runs.map(covers))).some(Boolean)) return `The run for ${head.slice(0, 7)} covers this one.`;
  await github.rerun(runs[0].id);
  return `The run for ${head.slice(0, 7)} was dropped before its turn, so it was started again and covers this one.`;
}

export async function passOver({ github, own, wait, say }) {
  let why = '';
  for (let i = 0; i < TRIES; i++) {
    if (i) await wait(10_000);
    try {
      say(await covered(github, own));
      why = '';
      break;
    } catch (e) {
      why = e.message;
    }
  }
  if (why) {
    say(`Not covered: ${why}. Run this again.`);
    return `not covered: ${why}. Run this again.`;
  }
  await github.cancel(own).catch(() => {});
  await wait(120_000);
  return 'the run was passed over but could not be cancelled';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: own, GITHUB_STEP_SUMMARY: summary } = process.env;
  const gh = async (...args) => (await promisify(execFile)('gh', args, { timeout: 15_000 })).stdout.trim();
  const github = {
    head: () => gh('api', `repos/${repo}/commits/main`, '--jq', '.sha'),
    runs: async (sha) =>
      JSON.parse(await gh('api', `repos/${repo}/actions/workflows/browser-scripts.yml/runs?event=push&branch=main&head_sha=${sha}`, '--jq', '[.workflow_runs[] | {id: (.id | tostring), status, conclusion}]')),
    reported: async (id) => (await gh('api', `repos/${repo}/actions/runs/${id}/jobs?per_page=100`, '--jq', '[.jobs[] | select(.name == "report" and .conclusion == "success")] | length')) !== '0',
    rerun: (id) => gh('run', 'rerun', id, '--repo', repo),
    cancel: (id) => gh('run', 'cancel', id, '--repo', repo)
  };
  const say = (line) => {
    console.log(line);
    if (summary) appendFileSync(summary, `${line}\n`);
  };
  const failed = await passOver({ github, own, wait: sleep, say });
  console.log(`::error::${failed}`);
  process.exit(1);
}
