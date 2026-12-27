import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HOME = mkdtempSync(join(tmpdir(), 'browsers-'));
const put = (path, text = '') => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const OWN = put(join(HOME, 'ours/chromium-1/chrome-linux/chrome'));
const SHELL = put(join(HOME, 'ours/chromium_headless_shell-1/shell'));
const FOREIGN = put(join(HOME, 'apps/Chrome'));
const LINK = join(HOME, 'ours/chromium-1/link');
symlinkSync(FOREIGN, LINK);
test.after(() => rmSync(HOME, { recursive: true, force: true }));

const started = [];
const type = (name) => ({
  name: () => name,
  executablePath: () => OWN,
  launch: async (options) => {
    started.push(options);
    return { close: async () => {} };
  }
});
const load = Module._load;
Module._load = (name, ...rest) => (name === 'playwright' ? { chromium: type('chromium'), webkit: type('webkit'), firefox: type('firefox') } : load(name, ...rest));
const { chromium, fullChromium, webkit } = createRequire(import.meta.url)('./index.js');
Module._load = load;

async function opens(engine, options, env = {}) {
  started.length = 0;
  for (const name of ['BROWSER_CHANNEL', 'INSTALLED_CHROME']) delete process.env[name];
  Object.assign(process.env, env);
  await (await engine.launch(options)).close();
  return started[0];
}

test('without a word a script gets a browser of playwright, never seen', async () => {
  assert.deepEqual(await opens(chromium), { headless: true });
  assert.deepEqual(await opens(fullChromium), { channel: 'chromium', headless: true });
  assert.deepEqual(await opens(webkit, { headless: false }), { headless: true });
  assert.equal((await opens(fullChromium, {}, { BROWSER_CHANNEL: 'chromium-headless-shell' })).channel, 'chromium-headless-shell');
});

test('an installed browser is refused before it starts, whoever names it', async () => {
  for (const channel of ['chrome', 'chrome-beta', 'chrome-dev', 'chrome-canary', 'msedge', 'msedge-beta', 'msedge-dev', 'msedge-canary']) {
    await assert.rejects(opens(chromium, { channel }), /is not one of Playwright's own browsers/);
    await assert.rejects(opens(fullChromium, {}, { BROWSER_CHANNEL: channel }), /is not one of Playwright's own browsers/);
    assert.equal(started.length, 0);
  }
});

test('a path is taken only inside the folder of playwright', async () => {
  for (const executablePath of [OWN, SHELL]) assert.equal((await opens(chromium, { executablePath })).executablePath, executablePath);
  for (const executablePath of [FOREIGN, LINK, join(HOME, 'ours/../apps/Chrome'), join(HOME, 'ours/../apps/none'), join(HOME, 'ours-too/chrome')]) {
    await assert.rejects(opens(chromium, { executablePath }), /is not one of Playwright's own browsers/);
    await assert.rejects(opens(webkit, { executablePath }), /is not one of Playwright's own browsers/);
    assert.equal(started.length, 0);
  }
});

test('one switch opens the chrome of the computer, for a person who means it', async () => {
  for (const engine of [chromium, fullChromium]) assert.equal((await opens(engine, {}, { INSTALLED_CHROME: '1' })).channel, 'chrome');
  assert.equal((await opens(webkit, {}, { INSTALLED_CHROME: '1' })).channel, undefined);
  assert.equal((await opens(fullChromium, {}, { INSTALLED_CHROME: '0' })).channel, 'chromium');
});

function check(name, text) {
  const repo = mkdtempSync(join(HOME, 'repo-'));
  execFileSync('git', ['init', '-q', repo]);
  put(join(repo, name), text);
  const { status, stdout } = spawnSync('node', [fileURLToPath(new URL('check.mjs', import.meta.url)), repo], { encoding: 'utf8' });
  return { red: status === 1, stdout };
}

test('the check is red when a script names an installed browser', () => {
  for (const [name, text] of [
    ['test/a.js', "chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })"],
    ['test/a.js', "chromium.launch({ channel: 'msedge-dev' })"],
    ['test/a.js', 'const opts = { "channel": "chrome-beta" };'],
    ['test/a.js', "const { chromium } = require('./browser');\nconst pick = 'chrome';\nchromium.launch({ channel: pick });"],
    ['test/a.js', 'chromium.launch({ executablePath: process.env.CHROME_PATH })'],
    ['test/ci/run.mjs', "const env = { BROWSER_CHANNEL: 'chrome' };"],
    ['scripts/a.sh', 'BROWSER_CHANNEL=chrome node test/auth.js'],
    ['.github/workflows/a.yml', 'env:\n  BROWSER_CHANNEL: msedge\n'],
    ['scripts/b.sh', 'INSTALLED_CHROME=1 node test/auth.js'],
    ['scripts/c.sh', '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version']
  ]) {
    const { red, stdout } = check(name, text);
    assert.ok(red && stdout.includes(name), `${text}: ${stdout}`);
  }
});

test('the check leaves the rest alone', () => {
  for (const [name, text] of [
    ['test/a.js', "const { fullChromium: chromium } = require('./browser');\nchromium.launch();"],
    ['test/a.js', "send({ channel: 'chromium', text: 'chrome' })"],
    ['scripts/a.sh', 'BROWSER_CHANNEL=chromium-headless-shell node test/auth.js'],
    ['frontend/vite.config.mts', "const browsers = { chrome: 'chrome', edge: 'edge' };"]
  ]) {
    const { red, stdout } = check(name, text);
    assert.ok(!red, `${text}: ${stdout}`);
  }
});
