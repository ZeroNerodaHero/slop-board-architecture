import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadOf, RUN_TURNS, tangled as over, TEXT_TURNS } from '../src/shared-components/about/directions.ts';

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

test('the bounds are where they say', () => {
  assert.equal(tangled(fill('אa', RUN_TURNS + 1)), false);
  assert.equal(tangled(fill('אa', RUN_TURNS + 2)), true);
  assert.equal(tangled('אa '.repeat(TEXT_TURNS)), false);
  assert.equal(tangled('אa '.repeat(TEXT_TURNS + 1)), true);
});

test('many short paragraphs add up, and the worst ones go first', () => {
  assert.equal(tangled(...Array<string>(500).fill(fill('אa', 17))), true);
  assert.deepEqual(over(['שלום ב-5', fill('אa'), 'hello עולם'].map(loadOf)), [1]);
  assert.deepEqual(over(['שלום ב-5', 'אa '.repeat(TEXT_TURNS), 'hello עולם'].map(loadOf)), [1]);
});

test('a text box that is being edited is left alone', () => {
  assert.match(src('RichText.tsx'), /if \(!editable\) \{\s+untangle\(el\);\s+splitLongWords\(el\);\s+\}/);
});
