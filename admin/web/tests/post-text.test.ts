import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };

registerHooks({
  resolve(specifier, context, next) {
    const shared = specifier.startsWith('@/');
    if ((!shared && !specifier.startsWith('.')) || !context.parentURL?.includes('/web/src/')) return next(specifier, context);
    const base = shared ? new URL(`../src/site/${specifier.slice(2)}`, import.meta.url).href : new URL(specifier, context.parentURL).href;
    return { url: [`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base, shortCircuit: true };
  },
  load(url, context, next) {
    if (!/\/web\/src\/.+\.tsx?$/.test(url)) return next(url, context);
    const source = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions, fileName: url }).outputText;
    return { format: 'module', source, shortCircuit: true };
  }
});

const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const every = (unit: string, gap: number, between: string) => `${unit.repeat(gap / unit.length)}${between}`.repeat(100).slice(0, 2_000);

test('the posts page draws every post through the bound', () => {
  assert.match(source('BoardPosts.tsx'), /<PostText text=\{p\.text\} \/>/);
  assert.equal(source('BoardPosts.tsx').match(/p\.text/g)?.length, 2);
});

test('an ordinary post is drawn as before', async () => {
  const { PostText } = await import(new URL('../src/PostText.tsx', import.meta.url).href);
  for (const text of ['hello', 'hello there my friend, '.repeat(80), 'שלום hello עולם 2024, '.repeat(80), 'می\u200cخواهم کتاب\u200cها را بخوانم '.repeat(60)])
    assert.equal(renderToStaticMarkup(createElement(PostText, { text })), `<p class="max-w-full whitespace-pre-wrap break-words">${text}</p>`);
});

test('a heavy post waits until it is near the screen, with every letter kept', async () => {
  const { PostText } = await import(new URL('../src/PostText.tsx', import.meta.url).href);
  for (const text of [every('a\u0e31', 200, ' Ж '), every('ب\u00a0', 200, '字'), every('א1', 200, '\u2003'), 'aא'.repeat(1_000), 'a\u0301'.repeat(1_000)]) {
    const html = renderToStaticMarkup(createElement(PostText, { text }));
    assert.ok(html.startsWith('<p class="max-w-full whitespace-pre-wrap break-words [content-visibility:auto]'), text.slice(0, 4));
    assert.equal(html.replace(/<[^>]*>/g, ''), text);
  }
});

test('a long word breaks inside its row', () => {
  assert.match(source('PostText.tsx'), /'max-w-full whitespace-pre-wrap break-words'/);
  assert.match(source('BoardPosts.tsx'), /\[overflow-wrap:anywhere\][^>]*>by \{p\.removedBy/);
  assert.match(source('BoardPosts.tsx'), /\[overflow-wrap:anywhere\][^>]*>\{p\.author\}/);
  assert.match(source('BoardViews.tsx'), /\[overflow-wrap:anywhere\][^>]*>\{b\.user\}/);
  assert.match(source('UserPage.tsx'), /break-words[^>]*>\{u\.bio\}/);
  assert.match(source('UserPage.tsx'), /\[overflow-wrap:anywhere\][^>]*>\{o\.display_name \?\? 'no name'\}/);
});
