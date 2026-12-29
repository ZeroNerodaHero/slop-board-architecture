import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const vite = join(root, 'node_modules/vite/bin/vite.js');
const PER_RELEASE = ['index.html', 'og-shell.html', 'version.json'];
const temp = mkdtempSync(join(tmpdir(), 'release-files-'));
after(() => rmSync(temp, { recursive: true, force: true }));

async function release(id: string): Promise<Map<string, Buffer>> {
  const out = join(temp, id);
  await promisify(execFile)(process.execPath, [vite, 'build', '--outDir', out, '--logLevel', 'error'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production', NODE_OPTIONS: '', BUILD: id, BUILD_VERSION: '' },
    timeout: 240_000,
    killSignal: 'SIGKILL'
  });
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
  return new Map(files.map((file) => [join(file.parentPath, file.name).slice(out.length + 1), readFileSync(join(file.parentPath, file.name))]));
}

test('two releases of the same code differ only in the pages that name the release', async () => {
  const [old, next] = await Promise.all([release('0ldbu1d'), release('nextbu1d')]);
  const added = [...next.keys()].filter((name) => !old.has(name));
  assert.equal(added.length, 0, `${added.length} of ${next.size} files have a new name, like ${added.slice(0, 5).join(', ')}`);
  assert.equal(old.size, next.size);
  assert.ok(old.size > 300);

  const sum = (file: Buffer) => createHash('sha256').update(file).digest('hex');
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
