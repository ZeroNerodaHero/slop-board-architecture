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

Object.assign(globalThis, { window: { innerWidth: 1_280 } });

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { PageView } = await import('../src/shared-components/about/PageView.tsx');
const { markdownToHtml } = await import('../src/infra/about-blocks.ts');

const fill = (unit: string, n = 10_000) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const nest = (marks: number, words: string) => '{2xl|'.repeat(marks) + words + '}'.repeat(marks);

const WRITTEN: Record<string, string> = {
  prose: fill('We walked along the river until the rain came and then we ran home. '),
  list: `## my favourite songs\n${fill('- a blue song\n', 9_900)}`,
  poem: fill('the river sleeps\nand so do we\n\n'),
  chinese: fill('我喜欢在周末和朋友一起去公园散步。'),
  korean: fill('오늘은 날씨가 좋습니다 '),
  japanese: fill('今日はとてもいい天気です。東京タワーに行きました、コーヒー。'),
  amharic: fill('ሰላም እንኳን ደህና መጣህ '),
  songs: fill('- **Naruto** 9/10\n'),
  russian: fill('Привет, меня зовут Аня, я люблю рисовать. '),
  hebrew: fill('שלום עולם, ילדים הולכים לבית ספר. '),
  kazakh: fill('Қазақстан — үлкен әдемі ел, біз оны жақсы көреміз. '),
  headings: fill('# a big day\nshort words\n'),
  sized: fill('{lg|a {xl|b **c** d} e} and more words '),
  threes: fill(`${nest(3, 'loud')} words that go on after it `),
  arabic: fill('مرحبا بالعالم هذا نص طويل '),
  address: `https://shop.example/${fill('office-first/', 2_000)}`
};
const HOSTILE: Record<string, string> = {
  run: nest(2, fill('W', 9_900)),
  arabic: fill('ب'),
  directions: fill('aא'),
  marks: `a${fill('\u0301', 9_900)}`
};

const HTML_MOST = 10_000;
const served = (md: string) => {
  const html = Buffer.from(markdownToHtml(md));
  if (html.length <= HTML_MOST) return html.toString();
  return html
    .subarray(0, HTML_MOST)
    .toString()
    .replace(/\ufffd+$/, '')
    .replace(/<[^>]*$/, '');
};

const place = (i: number) => ({ id: `tttttttt${100 + i}`, kind: 'text', col: 1 + (i % 2) * 8, row: 1 + 2 * Math.floor(i / 2), w: 8, h: 2 });
const LOOKS = {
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
const cells = (texts: string[], htmlOf = markdownToHtml) => {
  const blocks = texts.map((md, i) => ({ ...LOOKS, ...place(i), href: '', title: '', sub: '', md, file: 0, bg: 0, html: htmlOf(md) }));
  const meta = { followers: 0, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
  const html = renderToStaticMarkup(createElement(PageView, { blocks, cols: 16, meta, name: 'ann', id: 'about' } as unknown as Parameters<typeof PageView>[0]));
  return [...html.matchAll(/<div id="about-tttttttt\d+" data-kind="text"[^>]*>/g)].map(([cell]) => ({
    waits: cell.includes('[content-visibility:auto]'),
    height: Number(/contain-intrinsic-height:auto (\d+)px/.exec(cell)?.[1] ?? 0)
  }));
};
const waiting = (texts: string[]) => cells(texts).map((cell) => cell.waits);

test('no block of a full page of ordinary text waits to be drawn', () => {
  for (const [name, md] of Object.entries(WRITTEN))
    assert.deepEqual(
      cells(
        Array.from({ length: 60 }, () => md),
        served
      ),
      Array.from({ length: 60 }, () => ({ waits: false, height: 0 })),
      name
    );
});

test('a block that takes too long waits, on a page of any size, and only that block', () => {
  const prose = WRITTEN.prose ?? '';
  for (const [name, md] of Object.entries(HOSTILE)) {
    assert.deepEqual(waiting([prose, md, prose]), [false, true, false], name);
    assert.deepEqual(waiting([md]), [true], name);
  }
});

test('blocks that only add up to too much wait, the heaviest first, until the rest fits', () => {
  const thai = fill('เด็กไทยไปโรงเรียนแต่เช้า');
  assert.deepEqual(waiting([thai, thai, thai]), [false, false, false]);
  const full = waiting(Array.from({ length: 60 }, (_, i) => (i % 2 ? thai : (WRITTEN.prose ?? ''))));
  assert.ok(full.every((waits, i) => i % 2 === 1 || !waits));
  assert.ok(full.some(Boolean) && full.some((waits, i) => i % 2 === 1 && !waits));
});

test('a waiting block keeps about the room its letters need', () => {
  const [run] = cells([HOSTILE.arabic ?? '']);
  assert.ok(run && run.height > 1_500 && run.height < 5_000, `${run?.height}`);
  const [cell] = cells([`${HOSTILE.arabic}\n${fill('- a\n', 2_000)}`.slice(0, 10_000 + 2_000)]);
  assert.ok(cell && run && cell.height > run.height + 500 * 20);
});
