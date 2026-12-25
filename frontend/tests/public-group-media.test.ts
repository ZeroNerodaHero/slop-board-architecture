import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { whyGone } = await import('../src/infra/chat-video.ts');
const { MediaGoneNote } = await import('../src/shared-components/MediaGoneNote.tsx');

function answers(status: number, error?: string): void {
  globalThis.fetch = (async (_: string, init?: RequestInit) =>
    new Response(init?.method === 'HEAD' || error === undefined ? null : JSON.stringify({ error }), { status })) as typeof fetch;
}

async function shown(status: number, error?: string): Promise<string | null> {
  answers(status, error);
  const why = await whyGone('/api/chat-images/one');
  return why === null || why === 'sensitive' ? why : renderToStaticMarkup(createElement(MediaGoneNote, { why })).replace(/<[^>]*>/g, '');
}

test('media that are not served say why, and never members only', async () => {
  const cases: [number, string | undefined, string | null][] = [
    [200, undefined, null],
    [401, 'log in to see this', 'not available'],
    [403, 'not yours to see', 'not available'],
    [403, undefined, 'not available'],
    [403, 'you are banned', 'you are banned'],
    [403, 'nsfw. join to see', 'nsfw. join to see'],
    [403, 'hidden', 'hidden: adult content is off in this group'],
    [404, 'no such picture', 'removed'],
    [409, 'sensitive', 'sensitive'],
    [410, 'removed', 'removed']
  ];
  for (const [status, error, want] of cases) assert.equal(await shown(status, error), want, `${status} ${error}`);
});

test('members only is written in one place, for a private group alone', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) =>
      readFileSync(src + file, 'utf8')
        .split('\n')
        .filter((line) => /members only/i.test(line))
        .map((line) => `${file.replaceAll('\\', '/')}: ${line.trim()}`)
    );
  assert.deepEqual(found, ["app/explore/ServerRoom.tsx: emptyWords={room.public !== false || mine || room.admin ? undefined : 'members only. join to read.'}"]);
});
