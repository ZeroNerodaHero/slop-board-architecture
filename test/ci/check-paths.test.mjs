import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SELF = 'test/ci/check-paths.test.mjs';
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter((path) => path && existsSync(ROOT + path));
const textOf = (path) => readFileSync(ROOT + path, 'utf8');
const HOLE = /\$?\{[^}]*\}/;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function shelf(files) {
  const all = new Set(files);
  const folders = new Set(['.']);
  for (const file of files) for (let at = posix.dirname(file); at !== '.'; at = posix.dirname(at)) folders.add(at);
  const named = (path, home) => {
    if (all.has(path)) return [path];
    const [start, ...rest] = path.split(HOLE);
    if (!rest.length || !start.includes('/') || start === `${home}/`) return [];
    const like = new RegExp(`^${[start, ...rest].map(escaped).join('.*')}$`);
    return files.filter((file) => like.test(file));
  };
  return { files, folders, named };
}

function words(text) {
  const split = (from) => (from.match(/[^'"`\s]+/g) ?? []).flatMap((word) => [word, word.replace(/^(\$?\{[^}]*\}|\$\w+)\//, '')]);
  const joined = text.replace(/\bdirname\(import\.meta\.dirname\)/g, "'..'").replace(/(['"`])\s*\)\s*\.join\(\s*(['"`])/g, '/').replace(/(['"`])\s*,\s*(['"`])/g, '/');
  return [...new Set([...split(text), ...split(joined)])];
}

const within = (folder, path) => path.startsWith(`${folder}/`);

function readByRust(crate, file, text, shelf) {
  const reads = new Set();
  const unclear = [];
  const add = (paths) => paths.forEach((path) => reads.add(path));

  for (const [, path] of text.matchAll(/(?:\binclude(?:_str|_bytes)?!\s*[([{]|#\[path\s*=)\s*"([^"]+)"/g)) add(shelf.named(posix.join(posix.dirname(file), path)));
  for (const word of words(text)) if (word.startsWith('../')) add(shelf.named(posix.join(crate, word)));

  const lines = text.split('\n');
  const indent = (line) => line.length - line.trimStart().length;
  const statement = (at) => {
    let to = at;
    while (to < lines.length - 1 && !lines[to].trimEnd().endsWith(';')) to += 1;
    return [at, to];
  };
  const around = (at) => {
    let from = at;
    while (from >= 0 && !(/^\s*(pub(\([^)]*\))? )?(const |async |unsafe )*fn /.test(lines[from]) && (from === at || indent(lines[from]) < indent(lines[at])))) from -= 1;
    if (from < 0) return statement(at);
    let to = from;
    if (!lines[from].trimEnd().endsWith('}')) while (to < lines.length - 1 && !(to > from && lines[to].trim().startsWith('}') && indent(lines[to]) === indent(lines[from]))) to += 1;
    return to < at ? statement(at) : [from, to];
  };
  for (const { index } of text.matchAll(/env!\(\s*"CARGO_MANIFEST_DIR"/g)) {
    const at = text.slice(0, index).split('\n').length - 1;
    const [from, to] = around(at);
    const block = lines.slice(from, to + 1).join('\n');
    if (!/(?<!\.)\.\.[/"]|\.parent\(\)|\.ancestors\(\)/.test(block)) continue;
    const found = words(block).flatMap((word) => [...shelf.named(posix.normalize(word)), ...(word.includes('../') ? shelf.named(posix.join(crate, word)) : [])]);
    if (found.length) add(found);
    else unclear.push(`${file}:${at + 1}`);
  }
  return { reads: [...reads].filter((path) => !within(crate, path)), unclear };
}

function readByPages(home, starts, readText, shelf) {
  const reads = new Map();
  const unclear = [];
  const queue = [...starts];
  const seen = new Set(queue);
  while (queue.length) {
    const file = queue.shift();
    const all = words(readText(file));
    const bases = new Set(file.endsWith('.sh') ? ['.'] : []);
    const found = new Set();
    const relative = all.filter((word) => /^\.\.?(\/|$)/.test(word));
    for (const word of relative) {
      for (const from of [posix.dirname(file), home]) {
        const path = posix.join(from, word).replace(/(.)\/$/, '$1');
        const files = shelf.named(path, home);
        files.forEach((one) => found.add(one));
        const folder = HOLE.test(path) ? posix.dirname(`${path.split(HOLE)[0]}x`) : path;
        const known = shelf.folders.has(folder);
        if (!files.length && known && folder !== home && !within(home, folder)) bases.add(folder);
        if (files.length || known) break;
      }
    }
    for (const base of bases) for (const word of all) if (!relative.includes(word) && word.split(HOLE)[0]) shelf.named(posix.join(base, word), home).forEach((one) => found.add(one));
    const outside = [...found].filter((path) => !within(home, path));
    for (const path of outside) reads.set(path, file);
    if (bases.size && !outside.length && !file.endsWith('.sh')) unclear.push(file);
    for (const path of found) {
      if (seen.has(path) || !within(home, path) || within(`${home}/src`, path) || !/\.(ts|tsx|mts|js|mjs|cjs|sh)$/.test(path)) continue;
      seen.add(path);
      queue.push(path);
    }
  }
  return { reads, unclear };
}

function starts(paths, file) {
  let on = false;
  for (const line of paths) {
    const not = line.startsWith('!');
    const like = (not ? line.slice(1) : line).replace(/\*\*\/|\*\*|\*|\?|[^*?]+/g, (part) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[part] ?? escaped(part));
    if (new RegExp(`^${like}$`).test(file)) on = !not;
  }
  return on;
}

function listsOf(flow) {
  const yaml = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.parse_file(ARGV[0]).to_ruby)', ROOT + flow], { encoding: 'utf8' }));
  const on = yaml.on ?? yaml.true;
  return { pull_request: on.pull_request?.paths ?? ['**'], push: on.push?.paths ?? ['**'] };
}

function missing(flow, lists, reads) {
  return [...reads].sort().flatMap(([path, by]) => {
    const where = Object.keys(lists).filter((when) => !starts(lists[when], path));
    return where.length ? [`add '${path}' to the paths under ${where.join(' and ')} in ${flow}, because ${by} reads it`] : [];
  });
}

function check(flow, own, reads, unclear) {
  assert.ok([...reads.keys()].some((path) => !own.some((folder) => within(folder, path))), 'this check found no file outside the folder of the tests, so it no longer sees how they name one');
  const always = [[flow, 'this check'], [SELF, 'this check']];
  const wrong = [
    ...missing(flow, listsOf(flow), new Map([...always, ...reads])),
    ...unclear.map((where) => `${where} leaves its own folder, but this check cannot tell which files it reads: write their whole paths from the top of the repo in that same place`)
  ];
  assert.ok(!wrong.length, `\n${wrong.join('\n')}\n`);
}

const real = shelf(tracked);
const picked = process.argv.slice(2);
const names = [];

function judge(name, crates, pages) {
  names.push(name);
  if (picked.length && !picked.includes(name)) return;
  test(`${name} starts for every file its tests read`, () => {
    const { reads, unclear } = readByTests(crates, pages);
    check(`.github/workflows/${name}.yml`, [...crates, ...pages], reads, unclear);
  });
}

function readByTests(crates, pages) {
  const reads = new Map();
  const unclear = [];
  for (const crate of crates) {
    for (const file of tracked.filter((path) => within(crate, path) && path.endsWith('.rs'))) {
      const got = readByRust(crate, file, textOf(file), real);
      for (const path of [file, ...got.reads]) reads.set(path, file);
      unclear.push(...got.unclear);
    }
  }
  for (const home of pages) {
    const tests = tracked.filter((path) => within(`${home}/tests`, path) && /\.(ts|tsx|mjs)$/.test(path));
    const got = readByPages(home, tests, textOf, real);
    for (const file of tests) reads.set(file, file);
    for (const [path, by] of got.reads) reads.set(path, by);
    unclear.push(...got.unclear);
  }
  return { reads, unclear };
}

judge('api-check', ['api', 'admin/api'], []);
judge('frontend-check', [], ['frontend']);
judge('admin-blog-check', ['admin/api', 'blog/api'], ['admin/web', 'blog/web']);

for (const name of picked) assert.ok(names.includes(name), `no check here is called '${name}', pick from: ${names.join(', ')}`);

test('the api and voice programs take nothing from frontend/tests, because a change there makes no release', () => {
  const shipped = (text) => text.replace(/^#\[cfg\(test\)\]\nmod \w+ \{\n[\s\S]*?^\}/gm, '');
  const line = 'const A: &str = include_str!("../../frontend/tests/a.json");\n';
  assert.ok(shipped(`${line}#[cfg(test)]\nmod tests {\n}\n`).includes('frontend/tests'));
  assert.ok(shipped(`#[cfg(test)]\nmod tests {\n}\n${line}`).includes('frontend/tests'));
  assert.ok(!shipped(`#[cfg(test)]\nmod tests {\n    ${line}}\n`).includes('frontend/tests'));
  const files = tracked.filter((path) => /^(api|voice)\/.*\.rs$/.test(path));
  assert.ok(files.length);
  assert.deepEqual(files.filter((path) => shipped(textOf(path)).includes('frontend/tests')), []);
});

const small = shelf(['api/src/a.rs', 'api/src/a.txt', 'fleet/hub.yml', 'fleet/node.yml', 'docs/a.md', 'run.sh', 'frontend/tests/a.test.ts', 'frontend/scripts/look.sh', 'frontend/src/a.ts', 'blog/web/Caddyfile']);
const M = 'env!("CARGO_MANIFEST_DIR")';

test('each way a rust test names a file is seen', () => {
  const see = (text) => readByRust('api', 'api/src/a.rs', text, small);
  const inFn = (body) => `mod tests {\n    #[test]\n    fn one() {\n        ${body}\n    }\n\n    fn two() {\n        read("docs/a.md");\n    }\n}\n`;
  const cases = [
    ['const A: &str = include_str!("../../docs/a.md");', ['docs/a.md']],
    ['const A: &[u8] = include_bytes!(\n    "../../run.sh"\n);', ['run.sh']],
    ['const A: &str = include_str!("a.txt");', []],
    [`const A: &str = include_str!(concat!(${M}, "/../docs/a.md"));`, ['docs/a.md']],
    [inFn(`read(concat!(${M}, "/../fleet/hub.yml"))`), ['fleet/hub.yml']],
    [inFn(`let root = Path::new(${M}).parent().unwrap();\n        root.join("fleet/hub.yml")`), ['fleet/hub.yml']],
    [inFn(`Path::new(${M}).join("..").join("fleet").join("hub.yml")`), ['fleet/hub.yml']],
    [inFn(`let read = |p: &str| Path::new(${M}).join("..").join(p);\n        for p in ["fleet/hub.yml", "run.sh"] {\n            read(p);\n        }`), ['fleet/hub.yml', 'run.sh']],
    [inFn(`read(Path::new(${M}).join("..").join(format!("fleet/{name}.yml")))`), ['fleet/hub.yml', 'fleet/node.yml']],
    [inFn('std::fs::read("../fleet/hub.yml")'), ['fleet/hub.yml']],
    [inFn(`let root = Path::new(${M}).join("..");\n        read(root.join("run.sh"));\n        read(root.join(format!("blog/web/{name}")))`), ['blog/web/Caddyfile', 'run.sh']],
    [inFn(`let root = Path::new(${M}).parent().unwrap();\n        read(root.join("run.sh"));\n        read(format!("{}/docs/a.md", root.display()))`), ['docs/a.md', 'run.sh']],
    [`fn shipped() {\n    go();\n}\n\nmod tests {\n    const A: &str = concat!(${M}, "/../docs/a.md");\n}\n`, ['docs/a.md']],
    [inFn(`println!("reading...");\n        Path::new(${M}).join("src")`), []],
    [inFn(`Path::new(${M}).join("src")`), []]
  ];
  for (const [text, want] of cases) assert.deepEqual({ reads: see(text).reads.sort(), unclear: see(text).unclear }, { reads: want, unclear: [] }, text);
  assert.deepEqual(see(`fn root() -> PathBuf {\n    Path::new(${M}).join("..")\n}\n`).unclear, ['api/src/a.rs:2']);
});

test('each way a frontend test names a file is seen', () => {
  const see = (text, sh = '') => {
    const { reads, unclear } = readByPages('frontend', ['frontend/tests/a.test.ts'], (path) => (path.endsWith('.sh') ? sh : text), small);
    return { reads: [...reads.keys()].sort(), unclear };
  };
  const cases = [
    ["import { a } from '../../docs/a.md'", ['docs/a.md']],
    ["readFileSync(join(import.meta.dirname, '../../fleet/hub.yml'))", ['fleet/hub.yml']],
    ["join(import.meta.dirname, '..', '..', 'fleet', 'hub.yml')", ['fleet/hub.yml']],
    ["const root = join(import.meta.dirname, '..', '..')\nread(join(root, 'run.sh'))", ['run.sh']],
    ["const read = (path) => join(import.meta.dirname, '../..', path)\nread('docs/a.md')", ['docs/a.md']],
    ['new URL(`../../fleet/${name}.yml`, import.meta.url)', ['fleet/hub.yml', 'fleet/node.yml']],
    ["const root = join(dirname(import.meta.dirname), '..')\nread(join(root, 'run.sh'))\nread(`${root}/docs/a.md`)", ['docs/a.md', 'run.sh']],
    ["const root = join(import.meta.dirname, '../..')\nread(join(root, 'run.sh'))\nread(join(root, `blog/web/${name}`))", ['blog/web/Caddyfile', 'run.sh']],
    ["readFileSync('../run.sh')", ['run.sh']],
    ["read('../src/a.ts'); fileName('../../etc'); say('docs/a.md')", []]
  ];
  for (const [text, want] of cases) assert.deepEqual(see(text), { reads: want, unclear: [] }, text);
  assert.deepEqual(see("spawnSync('sh', [join(import.meta.dirname, '..', 'scripts', 'look.sh')])", 'cd "$(dirname "$0")/../.."\ncat fleet/hub.yml "$ROOT/run.sh"'), { reads: ['fleet/hub.yml', 'run.sh'], unclear: [] });
  for (const text of ["const root = join(import.meta.dirname, '../..')", 'read(`../../${path}`)']) assert.deepEqual(see(text), { reads: [], unclear: ['frontend/tests/a.test.ts'] }, text);
});

test('a path list is read the way github reads it, and the message says what to add where', () => {
  assert.ok(starts(['api/**'], 'api/src/a.rs') && starts(['**.yml'], 'fleet/hub.yml') && starts(['**/a.md'], 'a.md') && starts(['fleet/*.yml'], 'fleet/hub.yml'));
  assert.ok(!starts(['fleet/*'], 'fleet/a/b.yml') && !starts(['api/**', '!api/a.md'], 'api/a.md') && !starts(['run.sh'], 'runXsh'));
  const lists = { pull_request: ['docs/**'], push: ['docs/**', 'run.sh'] };
  assert.deepEqual(missing('x.yml', lists, new Map([['docs/a.md', 'a.rs'], ['run.sh', 'a.rs'], ['fleet/hub.yml', 'b.rs']])), [
    "add 'fleet/hub.yml' to the paths under pull_request and push in x.yml, because b.rs reads it",
    "add 'run.sh' to the paths under pull_request in x.yml, because a.rs reads it"
  ]);
});
