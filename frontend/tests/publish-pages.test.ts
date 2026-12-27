import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'publish-pages.sh');

function build(root: string, name: string, assets: string[]): string {
  const dist = join(root, `dist-${name}`);
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), `<script src="/assets/${assets[0]}"></script>`);
  writeFileSync(join(dist, 'version.json'), `${JSON.stringify({ build: name })}\n`);
  writeFileSync(join(dist, `only-${name}.txt`), name);
  for (const asset of assets) writeFileSync(join(dist, 'assets', asset), asset);
  return dist;
}

function publish(srv: string, dist: string, keep?: number, version?: string, path = process.env.PATH): void {
  const env = { ...process.env, PATH: path, PAGES_SRV: srv, PAGES_DIST: dist, BUILD_VERSION: version ?? '', ...(keep ? { PAGES_KEEP_RELEASES: String(keep) } : {}) };
  execFileSync('sh', [script], { env, stdio: 'pipe', timeout: 60_000 });
}

function countedTools(root: string): { path: string; count: () => number } {
  const bin = join(root, 'bin');
  const log = join(root, 'started');
  mkdirSync(bin);
  writeFileSync(log, '');
  for (const tool of ['awk', 'cat', 'cp', 'cut', 'dirname', 'find', 'grep', 'ls', 'mkdir', 'mktemp', 'mv', 'rm', 'sed', 'sort', 'tail', 'tr', 'wc', 'xargs']) {
    const real = ['/bin', '/usr/bin'].map((dir) => join(dir, tool)).find((file) => existsSync(file));
    assert.ok(real, `${tool} is missing`);
    writeFileSync(join(bin, tool), `#!/bin/sh\necho ${tool} >> '${log}'\nexec ${real} "$@"\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  return {
    path: `${bin}:/usr/bin:/bin`,
    count: () => {
      const started = readFileSync(log, 'utf8').split('\n').length - 1;
      writeFileSync(log, '');
      return started;
    },
  };
}

function assets(srv: string): string[] {
  return readdirSync(join(srv, 'assets')).sort();
}

test('a deploy keeps the previous builds assets so open tabs still load their chunks', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(join(srv, 'assets'), { recursive: true });
    writeFileSync(join(srv, 'assets', 'live-old.js'), 'old');
    writeFileSync(join(srv, 'index.html'), 'old');
    publish(srv, build(root, 'b1', ['index-b1.js', 'About-b1.js', 'shared.js']));
    assert.deepEqual(assets(srv), ['About-b1.js', 'index-b1.js', 'live-old.js', 'shared.js']);
    publish(srv, build(root, 'b2', ['index-b2.js', 'About-b2.js', 'shared.js']));
    assert.deepEqual(assets(srv), ['About-b1.js', 'About-b2.js', 'index-b1.js', 'index-b2.js', 'live-old.js', 'shared.js']);
    assert.match(readFileSync(join(srv, 'index.html'), 'utf8'), /index-b2/);
    assert.equal(existsSync(join(srv, 'only-b1.txt')), false);
    assert.equal(existsSync(join(srv, 'only-b2.txt')), true);
    assert.equal(
      readdirSync(srv).some((f) => f.startsWith('.publish-')),
      false
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('only the last few deploys keep their assets, and the current build is never pruned', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(srv, { recursive: true });
    for (let i = 1; i <= 5; i++) publish(srv, build(root, `b${i}`, [`index-b${i}.js`, 'shared.js']), 5);
    assert.deepEqual(assets(srv), ['index-b1.js', 'index-b2.js', 'index-b3.js', 'index-b4.js', 'index-b5.js', 'shared.js']);
    publish(srv, build(root, 'b6', ['index-b6.js', 'shared.js']), 5);
    publish(srv, build(root, 'b7', ['index-b7.js', 'shared.js']), 5);
    assert.deepEqual(assets(srv), ['index-b3.js', 'index-b4.js', 'index-b5.js', 'index-b6.js', 'index-b7.js', 'shared.js']);
    assert.deepEqual(readdirSync(join(srv, '.releases')).sort(), ['3-b3', '4-b4', '5-b5', '6-b6', '7-b7']);
    publish(srv, build(root, 'b1', ['index-b1.js', 'shared.js']), 5);
    assert.deepEqual(assets(srv), ['index-b1.js', 'index-b4.js', 'index-b5.js', 'index-b6.js', 'index-b7.js', 'shared.js']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the current build survives a release list that was tampered with', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(join(srv, '.releases'), { recursive: true });
    for (let i = 1; i <= 20; i++) writeFileSync(join(srv, '.releases', `${900 + i}-future`), '');
    publish(srv, build(root, 'now', ['index-now.js']));
    assert.deepEqual(assets(srv), ['index-now.js']);
    assert.equal(readdirSync(join(srv, '.releases')).length, 20);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('twenty deploys are kept by default', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(srv, { recursive: true });
    for (let i = 1; i <= 21; i++) publish(srv, build(root, `b${i}`, [`index-b${i}.js`]));
    assert.equal(assets(srv).length, 20);
    assert.equal(assets(srv).includes('index-b1.js'), false);
    assert.equal(assets(srv).includes('index-b21.js'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the image version tag lands in version.json beside the build', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(srv, { recursive: true });
    const dist = build(root, 'b1', ['index-b1.js']);
    publish(srv, dist, undefined, 'v901');
    assert.equal(readFileSync(join(srv, 'version.json'), 'utf8'), '{"build":"b1","version":"v901"}\n');
    assert.equal(readFileSync(join(dist, 'version.json'), 'utf8'), '{"build":"b1"}\n');
    publish(srv, dist, undefined, 'v9"; x');
    assert.equal(readFileSync(join(srv, 'version.json'), 'utf8'), '{"build":"b1"}\n');
    publish(srv, dist);
    assert.equal(readFileSync(join(srv, 'version.json'), 'utf8'), '{"build":"b1"}\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a publish starts as many programs for many files as for a few', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const tools = countedTools(root);
    const started = (files: number): number => {
      const srv = join(root, `srv-${files}`);
      mkdirSync(srv);
      const names = (n: string) => Array.from({ length: files }, (_, i) => `${n}-${i}.js`);
      for (const n of ['a', 'b', 'c']) publish(srv, build(root, `${n}${files}`, names(n)), 2, undefined, tools.path);
      tools.count();
      publish(srv, build(root, `d${files}`, names('d')), 2, undefined, tools.path);
      assert.deepEqual(assets(srv), [...names('c'), ...names('d')].sort());
      return tools.count();
    };
    const few = started(3);
    const many = started(150);
    assert.ok(few > 0);
    assert.ok(many <= few + 5, `${few} programs for 3 files, ${many} for 150`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a file goes or stays by its whole name, odd letters included', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(join(srv, 'assets'), { recursive: true });
    const kept = ['a b.js', 'x.js.br', '[a].js', 'q\'u"o.js', '$HOME.js', 'k=v.js', 'back\\nslash.js', '-r.js', '*.js'];
    publish(srv, build(root, 'b1', kept));
    const stale = ['x.js', 'x.js.b', 'a.js', 'a  b.js', 'x.js.br2', 'k=v', '-r', 'c d.js'];
    for (const name of stale) writeFileSync(join(srv, 'assets', name), 'stale');
    writeFileSync(join(srv, 'old page.html'), 'stale');
    publish(srv, build(root, 'b2', ['index-b2.js']));
    assert.deepEqual(assets(srv), [...kept, 'index-b2.js'].sort());
    assert.equal(existsSync(join(srv, 'old page.html')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lists that name nothing never empty the assets', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(srv);
    publish(srv, build(root, 'b1', ['index-b1.js', 'shared.js']));
    writeFileSync(join(srv, '.releases', '1-b1'), '\n');
    const empty = build(root, 'b2', ['gone.js']);
    rmSync(join(empty, 'assets', 'gone.js'));
    publish(srv, empty);
    assert.deepEqual(assets(srv), ['index-b1.js', 'shared.js']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('assets land before any page that names them, and index.html lands last', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(srv);
    const dist = build(root, 'b1', ['index-b1.js', 'shared.js']);
    mkdirSync(join(dist, 'assets', 'deep'));
    writeFileSync(join(dist, 'assets', 'deep', 'late.js'), 'late');
    writeFileSync(join(dist, '404.html'), 'page');
    const bin = join(root, 'bin');
    const log = join(root, 'moves');
    mkdirSync(bin);
    writeFileSync(join(bin, 'mv'), `#!/bin/sh\nfor f; do printf '%s\\n' "$f" >> '${log}'; done\nexec /bin/mv "$@"\n`);
    chmodSync(join(bin, 'mv'), 0o755);
    publish(srv, dist, undefined, undefined, `${bin}:${process.env.PATH}`);
    const moved = readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('/.publish-')).map((line) => line.replace(/^.*\/\.publish-[^/]*\/(\.\/)?/, ''));
    const lastAsset = moved.findLastIndex((file) => file.startsWith('assets/'));
    const firstOther = moved.findIndex((file) => !file.startsWith('assets/'));
    assert.equal(moved.length, 7);
    assert.ok(lastAsset < firstOther, moved.join(' '));
    assert.equal(moved.at(-1), 'index.html');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a file list that breaks off publishes nothing', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-'));
  try {
    const srv = join(root, 'srv');
    mkdirSync(srv);
    publish(srv, build(root, 'b1', ['index-b1.js']));
    const dist = build(root, 'b2', ['index-b2.js']);
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'find'), '#!/bin/sh\n/usr/bin/find "$@"\nexit 1\n');
    chmodSync(join(bin, 'find'), 0o755);
    assert.throws(() => publish(srv, dist, undefined, undefined, `${bin}:${process.env.PATH}`));
    assert.match(readFileSync(join(srv, 'index.html'), 'utf8'), /index-b1/);
    assert.deepEqual(assets(srv), ['index-b1.js']);
    publish(srv, dist);
    assert.match(readFileSync(join(srv, 'index.html'), 'utf8'), /index-b2/);
    assert.equal(existsSync(join(srv, 'only-b2.txt')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
