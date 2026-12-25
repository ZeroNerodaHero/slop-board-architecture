import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { markdownToHtml } from '../src/infra/markdown.ts';
import { deepSizes } from '../src/shared-components/about/size-boxes.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components/about', file), 'utf8');

test('size marks that grow letters stop at one ceiling, which three of the largest just reach', () => {
  const rules = [...src('HtmlView.tsx').matchAll(/\[data-size="(\w+)"\]\]:text-\[length:([^\]]+)\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rules, [
    ['xs', '0.75em'],
    ['sm', '0.875em'],
    ['lg', 'min(1.25em,8rem)'],
    ['xl', 'min(1.5em,8rem)'],
    ['2xl', 'min(2em,8rem)']
  ]);
  assert.ok(src('HtmlView.tsx').includes('[&:not([contenteditable])_[data-size]_[data-size]_[data-size]_[data-size]]:contents'));
});

test('only a size mark inside three others is deep', () => {
  const nest = (n: number, words: string) => '{lg|'.repeat(n) + words + '}'.repeat(n);
  for (const md of ['words', nest(3, 'a **b** c'), `${nest(3, 'a')} ${nest(3, 'b')}`, nest(1, 'a ').repeat(20), `**${nest(3, '[a](https://x.example)')}**`]) assert.equal(deepSizes(markdownToHtml(md)), false, md);
  for (const md of [nest(4, 'a'), `# ${nest(4, 'a')}`, `${nest(2, 'a')}\n- ${nest(3, `b **${nest(1, 'c')}**`)}`]) assert.equal(deepSizes(markdownToHtml(md)), true, md);
});
