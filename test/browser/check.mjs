import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.argv[2] || fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = /\.([cm]?[jt]sx?|py|sh|ya?ml)$|(^|\/)[^./]+$/;
const LOUD = [
  /['"`/](@playwright\/test|(playwright|puppeteer)(-core|-extra)?)(\/[^'"`]*)?['"`]/,
  /^\s*(from|import)\s+(playwright|pyppeteer|selenium)\b/m,
  /\bplaywright\s+(?!install\b)(test|open|codegen|screenshot|pdf|cr|wk|ff)\b/,
  /--headless|--remote-debugging-p|chrome-headless-shell|Google Chrome\.app|google-chrome|selenium-webdriver/
];
const NAME = String.raw`(chrome|msedge)(-(beta|dev|canary))?`;
const INSTALLED = [
  new RegExp(String.raw`\b(channel|\w*CHANNEL)['"]?\s*[:=][^,;}\n]*?(?<![\w-])${NAME}(?![\w-])`),
  /\bexecutablePath\b/,
  /\bINSTALLED_CHROME\b/,
  /Microsoft Edge( \w+)?\.app|\bmicrosoft-edge\b|\/opt\/(google\/chrome|microsoft\/msedge)/
];
const QUOTED = new RegExp(String.raw`['"\x60]${NAME}['"\x60]`);
const OPENS = /['"`/]browser(\/index(\.js)?)?['"`]/;

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\0')
  .filter((file) => SCRIPT.test(file) && !file.startsWith('test/browser/') && existsSync(join(REPO, file)));
const loud = files.flatMap((file) => {
  const text = readFileSync(join(REPO, file), 'utf8');
  const said = (signs, why) => signs.flatMap((sign) => sign.exec(text)?.[0].trim() ?? []).map((what) => `FAIL  ${file} ${why} (${what}): use test/browser`);
  return [...said(LOUD, 'opens a browser on its own'), ...said(OPENS.test(text) ? [...INSTALLED, QUOTED] : INSTALLED, 'names an installed browser')];
});
console.log(loud.join('\n') || `PASS  ${files.length} scripts in the repo, every browser comes from test/browser`);
process.exit(loud.length ? 1 : 0);
