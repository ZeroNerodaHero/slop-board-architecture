import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { steadyEntryName } from '../scripts/steady-entry-name.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const vite = join(root, 'node_modules/vite/bin/vite.js');
const PER_RELEASE = ['index.html', 'og-shell.html', 'version.json'];
const temp = mkdtempSync(join(tmpdir(), 'release-files-'));
after(() => rmSync(temp, { recursive: true, force: true }));

type Change = readonly [file: string, from: string, to: string];
const ROOM = 'src/app/explore/ServerRoom.tsx';
const NEW_WORD: Change = [ROOM, 'pinned messages: ', 'pinned lines: '];
const NEW_CLASS: Change = [ROOM, 'className="flex justify-end"', 'className="flex justify-end pt-[1.2345rem]"'];
const NEW_API: Change = ['src/infra/api.ts', 'voice message too big. ', 'voice message too large. '];

function changedCopy(id: string, [file, from, to]: Change): string {
  const copy = join(temp, `${id}-code`);
  cpSync(root, copy, { recursive: true, filter: (path) => !['node_modules', 'dist'].includes(relative(root, path)) });
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
  const code = readFileSync(join(copy, file), 'utf8');
  assert.equal(code.split(from).length, 2, `one place to change in ${file}`);
  writeFileSync(join(copy, file), code.replace(from, to));
  return copy;
}

async function release(id: string, change?: Change): Promise<Map<string, Buffer>> {
  const out = join(temp, id);
  await promisify(execFile)(process.execPath, [vite, 'build', '--outDir', out, '--logLevel', 'error'], {
    cwd: change ? changedCopy(id, change) : root,
    env: { ...process.env, NODE_ENV: 'production', NODE_OPTIONS: '', BUILD: id, BUILD_VERSION: '' },
    timeout: 240_000,
    killSignal: 'SIGKILL'
  });
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
  return new Map(files.map((file) => [join(file.parentPath, file.name).slice(out.length + 1), readFileSync(join(file.parentPath, file.name))]));
}

const builds = Promise.all([release('0ldbu1d'), release('nextbu1d'), release('ed1tbu1d', NEW_WORD), release('sty1bu1d', NEW_CLASS), release('ap1bu1d0', NEW_API)]);
const sum = (file: Buffer) => createHash('sha256').update(file).digest('hex');
const textOf = (files: Map<string, Buffer>, name: string) => files.get(name)!.toString();
const namedIn = (text: string) => [...new Set([...text.matchAll(/assets\/[\w.~-]+\.(?:js|css)/g)].map((found) => found[0]))];
const codeOf = (files: Map<string, Buffer>) => [...files.keys()].filter((name) => /^assets\/(?!boot-).*\.js$/.test(name) && !name.endsWith('.again.js'));
const bootOf = (files: Map<string, Buffer>) => namedIn(textOf(files, 'index.html')).find((name) => name.startsWith('assets/boot-'))!;

function partsOf(files: Map<string, Buffer>, page: { __mended?: Record<string, unknown> } = {}) {
  const table = textOf(files, bootOf(files))
    .split('(function(){\n')
    .find((script) => script.includes('self.__partFiles'))!
    .split('})();\n')[0]!
    .replace('import(', 'load(');
  new Function('self', 'load', table)(page, (url: string) => url);
  return page as typeof page & { __part: (key: string) => unknown; __partFiles: (key: string) => string[] };
}

test('two releases of the same code differ only in the pages that name the release', async () => {
  const [old, next] = await builds;
  const added = [...next.keys()].filter((name) => !old.has(name));
  assert.equal(added.length, 0, `${added.length} of ${next.size} files have a new name, like ${added.slice(0, 5).join(', ')}`);
  assert.equal(old.size, next.size);
  assert.ok(old.size > 300);

  const changed = [...old.keys()].filter((name) => !name.endsWith('.map') && sum(old.get(name)!) !== sum(next.get(name)!));
  assert.deepEqual(changed.sort(), PER_RELEASE);

  for (const [id, files] of [['0ldbu1d', old], ['nextbu1d', next]] as const) {
    const naming = [...files].filter(([, file]) => file.includes(id)).map(([name]) => name);
    assert.deepEqual(naming.sort(), PER_RELEASE);
    for (const page of ['index.html', 'og-shell.html']) {
      assert.equal(files.get(page)!.toString().split(`<meta name="build" content="${id}">`).length, 2, `${page} names its release once`);
    }
  }
});

const plain = (name: string) => name.replace(/-[\w-]{8,10}(?=\.)/, '');
const stylesheetOf = (files: Map<string, Buffer>) => /var h="\/(assets\/[^"]+\.css)"/.exec(textOf(files, bootOf(files)))?.[1];

function onlyThatPage(old: Map<string, Buffer>, next: Map<string, Buffer>) {
  const first = namedIn(textOf(next, 'index.html'));
  assert.ok(first.length > 50);
  const fresh = first.filter((name) => !old.has(name));
  assert.deepEqual(fresh, [bootOf(next)], `${fresh.length} of ${first.length} files of the first load have a new name`);

  const added = [...next.keys()].filter((name) => /\.(js|css)$/.test(name) && !old.has(name)).map(plain);
  assert.ok(added.includes('assets/ServerRoom.js') && added.includes('assets/ServerRoom.again.js'));
  assert.ok(added.length < 12, `${added.length} files have a new name: ${added.join(', ')}`);

  const twofold = [...next.keys()].filter((name) => name.startsWith('assets/') && !name.endsWith('.map') && old.has(name) && sum(old.get(name)!) !== sum(next.get(name)!));
  assert.deepEqual(twofold, [], 'one name never has two contents');
  return added;
}

test('a release that changes one page gives only that page and the boot file a new name', async () => {
  const [old, , next] = await builds;
  const added = onlyThatPage(old, next);
  assert.deepEqual(added.filter((name) => name.endsWith('.css')), []);
});

test('a release that adds a class gives only that page, the stylesheet and the boot file a new name', async () => {
  const [old, , , next] = await builds;
  const added = onlyThatPage(old, next);
  assert.deepEqual(added.filter((name) => name.endsWith('.css')), ['assets/index.css']);
  for (const [files, styled] of [[old, false], [next, true]] as const) {
    const sheet = stylesheetOf(files)!;
    assert.equal(textOf(files, sheet).includes('1.2345rem'), styled, `${sheet} is the stylesheet of its own release`);
    assert.ok(partsOf(files).__partFiles('ServerRoom').includes(sheet), 'a lazy part asks for the same stylesheet as the page');
  }
});

const REACT = ['react', 'react-dom', 'scheduler'];

function reactOf(files: Map<string, Buffer>) {
  const maps = [...files].filter(([name]) => name.endsWith('.js.map')).map(([name, map]) => [name.slice(0, -4), (JSON.parse(map.toString()) as { sources: string[] }).sources] as const);
  return REACT.map((lib) => {
    const holders = maps.filter(([, sources]) => sources.some((source) => source.includes(`/node_modules/${lib}/`))).map(([name]) => name);
    assert.equal(holders.length, 1, `${lib} is in ${holders.join(', ')}`);
    return holders[0]!;
  });
}

test('a release that changes a file nearly everything imports leaves the file with React its name', async () => {
  const [old, , , , next] = await builds;
  const main = (files: Map<string, Buffer>) => /<script type="module"[^>]* src="\/([^"]+)"/.exec(textOf(files, 'index.html'))![1]!;
  assert.notEqual(main(next), main(old));
  assert.deepEqual(reactOf(next), reactOf(old));
  for (const files of [old, next]) {
    const [file, ...others] = new Set(reactOf(files));
    assert.deepEqual(others, []);
    assert.ok(namedIn(textOf(files, 'index.html')).includes(file!), `${file} is not in the first load`);
  }
});

test('the boot file names every lazy part and the files it needs, and no other file does', async () => {
  const [old, , next] = await builds;
  for (const files of [old, next]) {
    const parts = partsOf(files);
    const code = new Map(codeOf(files).map((name) => [name, textOf(files, name)]));
    const keys = new Set<string>();
    for (const [name, text] of code) {
      const exportsOf = (key: string) =>
        new Set([...textOf(files, String(parts.__part(key)).slice(1)).matchAll(/(?<=[{,])(?:[\w$]+ as )?([\w$]+)(?=[,}])|\bexport (default)\b/g)].map((found) => found[1] ?? found[2]!));
      for (const found of text.matchAll(/__part\(([`"'][^`"']+[`"'])\)/g)) {
        keys.add(found[1]!.slice(1, -1));
        assert.ok(text.slice(found.index, found.index + 400).includes(`,${found[1]})`), `${name} asks for ${found[1]} without its list of files`);
      }
      for (const [, key, wanted] of text.matchAll(/__part\([`"']([^`"']+)[`"']\)\.then\((\w+)=>(?:\(\{default:)?(?:\w+\([^,()]*,)?\2\.([\w$]+)/g).map((found) => [found[0], found[1]!, found[3]!]))
        assert.ok(exportsOf(key!).has(wanted!), `${name} wants ${wanted} of ${key}`);
      for (const [, wanted, key] of text.matchAll(/\{([\w$]+)(?::[\w$]+)?\}=await globalThis\.__part\([`"']([^`"']+)[`"']\)/g))
        assert.ok(exportsOf(key!).has(wanted!), `${name} wants ${wanted} of ${key}`);
    }
    assert.ok(keys.size > 50);

    const needed = (name: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(name)) return seen;
      seen.add(name);
      for (const found of (code.get(name) ?? '').matchAll(/(?:\bfrom|\bimport)\s*[`"']\.\/([\w.~-]+\.js)[`"']/g)) needed(`assets/${found[1]}`, seen);
      return seen;
    };
    const first = new Set(namedIn(textOf(files, 'index.html')));
    const own = new Set<string>();
    for (const key of keys) {
      const file = String(parts.__part(key)).slice(1);
      own.add(file);
      assert.ok(file.startsWith(`assets/${key.replace(/~\d+$/, '')}-`), `${key} is ${file}`);
      const listed = parts.__partFiles(key);
      for (const name of [file, ...listed]) assert.ok(files.has(name), `${key} names ${name}, which was not built`);
      const wanted = [...needed(file)].filter((name) => !first.has(name) || name === file);
      if (needed(file).size === 1) assert.deepEqual(listed, []);
      else assert.deepEqual(listed.filter((name) => name.endsWith('.js')).sort(), wanted.sort(), `${key} needs other files`);
      if (listed.length > 0) assert.equal(listed[0], file, `${key} is not first in its own list`);
    }
    assert.equal(own.size, keys.size);
    const styles = [...files.keys()].filter((name) => name.endsWith('.css'));
    const styled = new Set([...keys].flatMap((key) => parts.__partFiles(key)).filter((name) => name.endsWith('.css')));
    assert.ok(styles.length > 1);
    assert.deepEqual([...styled].sort(), styles.sort(), 'every stylesheet comes with the parts that need it');

    const written = [...code].flatMap(([name, text]) => [...text.matchAll(/__VITE_PRELOAD__|__vite__mapDeps|\bimport\([`"']\.\/[^)]*/g)].map((found) => `${name}: ${found[0]}`));
    assert.deepEqual(written, []);
  }
});

test('a part brought back through a new door is used instead of its failed file', async () => {
  const [old] = await builds;
  const file = String(partsOf(old).__part('Notifications'));
  const door = Promise.resolve({});
  const parts = partsOf(old, { __mended: { [file.replace('/assets/', './')]: door } });
  assert.equal(parts.__part('Notifications'), door);
  assert.match(String(parts.__part('UserModal')), /^\/assets\/UserModal-[\w-]{8}\.js$/);
});

test('a page whose boot file did not come asks for its table once more, and a file that stays away fails like a missing part', async () => {
  const [old] = await builds;
  const name = [...codeOf(old)].find((file) => textOf(old, file).includes('__partsOnly'))!;
  const asked: { src: string; onload?: () => void }[] = [];
  const failed: { payload: Error; files: string[] }[] = [];
  const page = {
    document: {
      querySelector: (wanted: string) => (wanted.startsWith('script') ? { src: `/${bootOf(old)}` } : null),
      getElementsByTagName: () => [],
      createElement: (tag: string) => ({ tag }),
      head: { append: (script: { src: string }) => asked.push(script), appendChild: () => undefined }
    },
    window: { dispatchEvent: (event: Event) => failed.push(event as unknown as (typeof failed)[number]) }
  };
  for (const [key, value] of Object.entries(page)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const load: (bring: () => Promise<unknown>, key: string) => Promise<unknown> = Object.values(await import(pathToFileURL(join(temp, '0ldbu1d', name)).href))[0] as never;

  const lost = assert.rejects(load(() => assert.fail('no table, no part'), 'Notifications'), /^TypeError: Failed to fetch dynamically imported module: \/assets\/boot-/);
  asked[0]!.onload!();
  await lost;
  assert.deepEqual(failed.map((event) => event.files), [[]]);

  const two = [load(async () => 'one', 'Notifications'), load(async () => 'two', 'UserModal')];
  assert.deepEqual(asked.map((script) => script.src), [`/${bootOf(old)}`, `/${bootOf(old)}`]);
  Object.assign(globalThis, { __partFiles: () => [] });
  asked[1]!.onload!();
  assert.deepEqual(await Promise.all(two), ['one', 'two']);

  Object.assign(globalThis, { __partFiles: (key: string) => [`assets/${key}.js`] });
  const broken = new TypeError('Importing a module script failed.');
  await assert.rejects(load(() => Promise.reject(broken), 'UserModal'));
  assert.deepEqual([failed[1]!.payload === broken, failed[1]!.files], [true, ['assets/UserModal.js']]);
});

test('the build stops when vite names the entry in another way', () => {
  type Hash = (chunk: { name: string; isEntry: boolean; viteMetadata?: { importedCss: Set<string> } }) => string | undefined;
  const named = (augmentChunkHash?: Hash) => {
    const css = { name: 'vite:css-post', augmentChunkHash };
    (steadyEntryName().configResolved as unknown as (config: { plugins: object[] }) => void)({ plugins: [css] });
    return css.augmentChunkHash!;
  };
  const chunk = (isEntry: boolean, ...styles: string[]) => ({ name: 'index', isEntry, viteMetadata: { importedCss: new Set(styles) } });
  const today: Hash = ({ viteMetadata }) => [...viteMetadata!.importedCss].join('') || undefined;

  assert.equal(named(today)(chunk(true, 'a.css', 'b.css')), undefined);
  assert.equal(named(today)(chunk(true)), undefined);
  assert.equal(named(today)(chunk(false, 'a.css', 'b.css')), 'a.cssb.css');
  assert.throws(() => named(), /^Error: vite's css-post changed shape: no augmentChunkHash$/);
  assert.throws(() => named((one) => `${today(one)}logo.svg`)(chunk(true, 'a.css')), /^Error: vite's css-post changed shape: it adds a\.csslogo\.svg to the name of index, not a\.css$/);
});
