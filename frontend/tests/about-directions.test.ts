import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadOf, tangled as over } from '../src/shared-components/about/directions.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components/about', file), 'utf8');
const tangled = (...lines: string[]) => over(lines.map(loadOf)).length > 0;
const fill = (unit: string, n = 9_900) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);

test('text that switches direction at every letter is tangled, whatever makes it switch', () => {
  for (const unit of [
    'aא',
    'سa',
    'א1',
    'a\u0661',
    'ס\u200e',
    'a\u200f',
    '\u202ea\u202c',
    '\u2067a\u2069',
    'سก',
    'א\u0964',
    'א\u0cbf',
    'س\u2060字\u2060',
    'س\u00a0字\u00a0',
    'א-a-',
    'س\u200da\u200d'
  ])
    assert.equal(tangled(fill(unit)), true, JSON.stringify(unit));
  assert.equal(tangled((fill('س', 32) + 'a').repeat(300)), true);
});

test('text people write is not tangled, however long', () => {
  for (const text of [
    '',
    fill('a1b2c3'),
    fill('א'),
    fill('שלום hello עולם 2024, ב-5:30 '),
    fill('مرحبا hello بالعالم ٢٠٢٤، (١٢٣) '),
    fill('漢字かな') + ' שלום',
    fill('שלום😀🎉 hi👍🏽 '),
    'https://he.site.example/חדשות/2024/05/כתבה-מספר-12345?utm_source=abc&utm_medium=social&utm_campaign=winter',
    `א.ב.ג ארה"ב צה"ל ${fill('a1b2c3', 300)}`,
    '\u202a+972-50-123-4567\u202c \u200fשלום\u200f '.repeat(100),
    'ה-API של ה-SDK ב-2024 '.repeat(100)
  ])
    assert.equal(tangled(text), false, text.slice(0, 40));
});

test('digits with signs between them switch beside hebrew, a lone separator does not', () => {
  for (const unit of ["1'", '1(', '1..', '1\u00a0\u00a0', '-٢', '߁1', '\u{1e950}1', 'א\u{18b00}', 'א\u{1aff0}', '٣،2', '٣:2:', '٣.2.', '٣1', '۴٣', '۴.٣'])
    assert.equal(tangled(`א ${fill(unit)}`), true, unit);
  assert.equal(tangled(`س ${fill('1+')}`), true);
  assert.equal(tangled(`س ${fill('²+')}`), true);
  assert.equal(loadOf('ב 12.5,3:4/5-6'), 0);
  assert.equal(loadOf('ב ١٢٫٥٠٠,٣'), 0);
  assert.ok(loadOf("ב 1'1") > 0);
});

test('real lists without spaces keep their order', () => {
  for (const text of [
    'א=1,ב=2,ג=3,ד=4,ה=5,ו=6,ז=7,ח=8,ט=9',
    'א1,א2,א3,א4,ב1,ב2,ב3,ב4,ג1,ג2,ג3,ג4',
    '#ישראל#israel#אהבה#love#מוזיקה#music#תלאביב#telaviv#קיץ#summer#ים#beach#חברים#friends#אוכל#food#טיול#trip',
    fill('השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 ')
  ])
    assert.equal(tangled(text), false, text.slice(0, 40));
  const links = fill('כתבה מספר 1 https://he.site.example/חדשות/2024/05/כתבה-מספר-12345?utm_source=whatsapp&utm_medium=social\n');
  assert.equal(tangled(...links.split('\n')), false);
});

test('many short paragraphs add up, and the worst ones go first', () => {
  assert.equal(tangled(...Array<string>(500).fill(fill('אa', 17))), true);
  assert.deepEqual(over(['שלום ב-5', fill('אa'), 'hello עולם'].map(loadOf)), [1]);
  assert.deepEqual(over(['שלום ב-5', fill('אa '), 'hello עולם'].map(loadOf)), [1]);
});

test('a text box that is being edited is left alone', () => {
  assert.match(src('RichText.tsx'), /const cheap = !editable && [^;]+;[^]+if \(!editable\) untangle\(el\);\s+if \(cheap\) drawCheaply\(el, room\);/);
});
