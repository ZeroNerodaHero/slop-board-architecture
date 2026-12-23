import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { MOBILE_QUERY } from '../src/infra/mobile.ts';

const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
const rule = css.match(/@supports \(font: -apple-system-body\) \{\s*@media \(pointer: fine\) \{\s*:is\(html, body\)::-webkit-scrollbar \{\s*width: ([^;]+);/)?.[1] ?? '';
const phone = Number(MOBILE_QUERY.match(/[\d.]+/)?.[0]);
const bar = (width: number) => Math.floor(new Function('min', 'max', 'vw', `return ${rule.replace(/100vw/g, 'vw').replace(/px/g, '')}`)(Math.min, Math.max, width));

test('the page scrollbar never moves a safari window across the phone width', () => {
  assert.ok(rule);
  for (let width = 320; width <= 1920; width++) assert.equal(width - bar(width) <= phone, width <= phone, `${width}px`);
});

test('the page scrollbar is 6px in every window but 768 to 773px', () => {
  for (let width = 320; width <= 1920; width++) if (width < 768 || width > 773) assert.equal(bar(width), 6, `${width}px`);
});
