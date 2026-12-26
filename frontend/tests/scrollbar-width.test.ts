import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { MOBILE_QUERY } from '../src/infra/mobile.ts';

const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
const rule = css.match(/@supports \(font: -apple-system-body\) \{\s*@media \(pointer: fine\) \{\s*:is\(html, body\)::-webkit-scrollbar \{\s*width: ([^;]+);/)?.[1] ?? '';
const phone = Number(MOBILE_QUERY.match(/[\d.]+/)?.[0]);
const bar = (width: number) => Math.floor(new Function('min', 'max', 'vw', `return ${rule.replace(/100vw/g, 'vw').replace(/px/g, '')}`)(Math.min, Math.max, width));

const LAYOUTS = [768, 1024, 1200, 1280];

test('the page scrollbar never moves a safari window across a width where the layout changes', () => {
  assert.ok(rule);
  assert.equal(Math.ceil(phone), LAYOUTS[0]);
  for (let width = 320; width <= 1920; width++) for (const from of LAYOUTS) assert.equal(width - bar(width) >= from, width >= from, `${width}px at ${from}px`);
});

test('the page scrollbar is 6px in every window but the 6 widths where a layout begins', () => {
  for (let width = 320; width <= 1920; width++) if (!LAYOUTS.some((from) => width >= from && width < from + 6)) assert.equal(bar(width), 6, `${width}px`);
});
