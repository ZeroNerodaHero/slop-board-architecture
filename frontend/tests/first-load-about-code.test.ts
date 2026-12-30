import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const SRC = join(import.meta.dirname, '../src');
const compilerOptions = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX };
const READER = ['infra/about-blocks.ts', 'infra/markdown.ts'];

function fileOf(from: string, name: string): string | null {
  const base = name.startsWith('@/') ? join(SRC, name.slice(2)) : name.startsWith('.') ? join(dirname(from), name) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((path) => /\.tsx?$/.test(path) && existsSync(path)) ?? null;
}

function importsOf(file: string): string[] {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions, fileName: file }).outputText;
  return ts
    .createSourceFile(file, js, ts.ScriptTarget.ESNext)
    .statements.flatMap((s) => ((ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? [s.moduleSpecifier.text] : []))
    .flatMap((name) => fileOf(file, name) ?? []);
}

function waysFrom(start: string): Map<string, string[]> {
  const ways = new Map<string, string[]>();
  const open: [string, string[]][] = [[join(SRC, start), []]];
  for (let next = open.shift(); next; next = open.shift()) {
    const [file, before] = next;
    const name = relative(SRC, file);
    if (ways.has(name)) continue;
    const way = [...before, name];
    ways.set(name, way);
    for (const to of importsOf(file)) open.push([to, way]);
  }
  return ways;
}

for (const start of ['infra/api.ts', 'infra/atoms/auth-atoms.ts', 'main.tsx']) {
  test(`${start} does not bring the about reader along`, () => {
    const ways = waysFrom(start);
    assert.ok(ways.size > 10, `only ${ways.size} files`);
    assert.deepEqual(
      READER.flatMap((file) => ways.get(file)?.join(' > ') ?? []),
      []
    );
  });
}

test('the walk does find the about reader where it is used', () => {
  const ways = waysFrom('shared-components/About.tsx');
  for (const file of READER) assert.ok(ways.has(file), file);
});

test('home does not bring the drawing of a news post along', () => {
  const ways = waysFrom('app/home/HomePage.tsx');
  assert.ok(ways.has('app/home/NewsPreviewCard.tsx'));
  for (const file of ['app/home/news-text.tsx', 'shared-components/about/HtmlView.tsx']) assert.equal(ways.get(file)?.join(' > '), undefined);
  assert.ok(waysFrom('app/home/NewsStart.tsx').has('shared-components/about/HtmlView.tsx'));
});
