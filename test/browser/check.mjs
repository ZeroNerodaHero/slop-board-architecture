import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS = process.argv[2] || fileURLToPath(new URL('..', import.meta.url));
const SKIPPED = new Set(['node_modules', 'browser', 'package.json', 'package-lock.json']);
const LOUD = [
  /['"`/](@playwright\/test|(playwright|puppeteer)(-core|-extra)?)(\/[^'"`]*)?['"`]/,
  /^\s*(from|import)\s+(playwright|pyppeteer|selenium)\b/m,
  /\bplaywright\s+(?!install\b)(test|open|codegen|screenshot|pdf|cr|wk|ff)\b/,
  /--headless|--remote-debugging-p|chrome-headless-shell|Google Chrome\.app|google-chrome|selenium-webdriver/
];

const files = readdirSync(TESTS, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.endsWith('.md'))
  .map((entry) => relative(TESTS, join(entry.parentPath, entry.name)))
  .filter((file) => !SKIPPED.has(file.split('/')[0]) && !file.includes('node_modules/'));
const loud = files.flatMap((file) => {
  const text = readFileSync(join(TESTS, file), 'utf8');
  return LOUD.flatMap((sign) => sign.exec(text)?.[0].trim() ?? []).map((what) => `FAIL  test/${file} opens a browser on its own (${what}): use require('./browser')`);
});
console.log(loud.join('\n') || `PASS  ${files.length} files under test/, every browser comes from test/browser`);
process.exit(loud.length ? 1 : 0);
