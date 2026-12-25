import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('.') || !context.parentURL?.includes('/frontend/src/')) return next(specifier, context);
    const base = new URL(specifier, context.parentURL).href;
    return next([`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base, context);
  },
  load(url, context, next) {
    if (url.endsWith('/about/BlockView.tsx')) return { format: 'module', source: 'export const BlockView = () => null;', shortCircuit: true };
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { PageView } = await import('../src/shared-components/about/PageView.tsx');
const { guessedHeight, neverWritten } = await import('../src/shared-components/about/waiting.ts');
const { markdownToHtml } = await import('../src/infra/about-blocks.ts');

const fill = (unit: string, n = 10_000) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const nest = (marks: number, words: string) => '{2xl|'.repeat(marks) + words + '}'.repeat(marks);

const WRITTEN: Record<string, string> = {
  prose: fill('We walked along the river until the rain came and then we ran home. '),
  list: `## my favourite songs\n${fill('- a blue song\n', 9_900)}`,
  poem: fill('the river sleeps\nand so do we\n\n'),
  chinese: fill('我喜欢在周末和朋友一起去公园散步。'),
  thai: fill('เด็กไทยไปโรงเรียนแต่เช้า'),
  headings: fill('# a big day\nshort words\n'),
  sized: fill('{lg|a {xl|b **c** d} e} and more words '),
  threes: fill(`${nest(3, 'loud')} words `),
  bilingual: fill('שלום hello עולם 2024, ב-5:30 '),
  address: `https://shop.example/${fill('office-first/', 2_000)}`,
  signs: `${fill('=', 2_048)}\n${fill('&', 2_048)}`
};
const ODD: Record<string, string> = {
  run: fill('W'),
  deep: nest(4, 'word'),
  deepList: `- ${nest(32, 'word')}`,
  directions: fill('aא')
};

const cells = (texts: string[]) => {
  const looks = {
    phone: 'full',
    fill: 'card',
    accent: '',
    paint: '',
    ink: '',
    edge: '',
    tint: '',
    from: '',
    to: '',
    font: 'geist',
    align: 'left',
    valign: 'top',
    pad: 12
  };
  const place = (i: number) => ({ id: `tttttttt${100 + i}`, kind: 'text', col: 1 + (i % 2) * 8, row: 1 + 2 * Math.floor(i / 2), w: 8, h: 2 });
  const blocks = texts.map((md, i) => ({ ...looks, ...place(i), href: '', title: '', sub: '', md, file: 0, bg: 0, html: markdownToHtml(md) }));
  const meta = { followers: 0, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
  const html = renderToStaticMarkup(createElement(PageView, { blocks, cols: 16, meta, name: 'ann', id: 'about' } as unknown as Parameters<typeof PageView>[0]));
  return [...html.matchAll(/<div id="about-tttttttt\d+" data-kind="text"[^>]*>/g)].map(([cell]) => ({
    waits: cell.includes('[content-visibility:auto]'),
    height: Number(/contain-intrinsic-height:auto (\d+)px/.exec(cell)?.[1] ?? 0)
  }));
};

test('text people write is never taken for the other kind', () => {
  for (const [name, md] of Object.entries(WRITTEN)) assert.equal(neverWritten(markdownToHtml(md)), false, name);
  for (const [name, md] of Object.entries(ODD)) assert.equal(neverWritten(markdownToHtml(md)), true, name);
});

test('no block of a full page of ordinary text waits to be drawn', () => {
  const texts = Array.from({ length: 60 }, (_, i) => Object.values(WRITTEN)[i % 11] ?? '');
  assert.deepEqual(
    cells(texts),
    texts.map(() => ({ waits: false, height: 0 }))
  );
});

test('a block nobody writes waits, on a page of any size, and only that block', () => {
  const [prose = '', run = ''] = [WRITTEN.prose, ODD.run];
  assert.deepEqual(
    cells([prose, run, prose]).map((cell) => cell.waits),
    [false, true, false]
  );
  assert.deepEqual(
    cells(Object.values(ODD)).map((cell) => cell.waits),
    [true, true, true, true]
  );
});

test('a waiting block keeps about the room its letters need', () => {
  const [cell] = cells([ODD.run ?? '']);
  assert.equal(cell?.height, guessedHeight(10_000, 500));
  assert.ok(guessedHeight(10_000, 390) > 3_000 && guessedHeight(10_000, 390) < 6_000);
  assert.ok(guessedHeight(10_000, 1_280) > 900 && guessedHeight(10_000, 1_280) < 1_800);
});
