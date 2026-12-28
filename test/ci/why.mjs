import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const WHAT = {
  'install-frontend': "the site's packages did not install",
  install: "the scripts' packages did not install",
  browsers: 'the browsers did not install',
  serve: 'the page server did not come up',
  images: "the stack's images did not load",
  stack: 'the stack did not come up'
};
const OUT = process.env.OUT || 'browser-results';
const file = `${OUT}/${process.env.SHARD}.why`;
const broken = Object.entries(JSON.parse(process.env.STEPS)).find(([id, step]) => WHAT[id] && step.outcome !== 'success' && step.outcome !== 'skipped');

mkdirSync(OUT, { recursive: true });
if (!existsSync(file)) writeFileSync(file, broken ? WHAT[broken[0]] : 'its machine was not ready');
