import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { POP_EDGE, POP_GAP, popAt } from '../src/shared-components/about/pop-place.ts';

const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../src/shared-components', f), 'utf8');
const view = { left: 0, top: 0, right: 400, bottom: 800 };
const seg = { left: 100, top: 100, right: 180, bottom: 128 };

test('the color popover opens under its segment, centered on it', () => {
  const at = popAt(seg, 200, 180, view);
  assert.equal(at.above, false);
  assert.equal(at.top, seg.bottom + POP_GAP);
  assert.equal(at.left, 40);
});

test('the color popover flips above when there is no room below', () => {
  const low = { left: 100, top: 700, right: 180, bottom: 728 };
  const at = popAt(low, 200, 180, view);
  assert.equal(at.above, true);
  assert.equal(at.top, low.top - POP_GAP - 180);
});

test('the color popover shifts to stay inside the viewport edge', () => {
  const right = { left: 340, top: 100, right: 396, bottom: 128 };
  assert.equal(popAt(right, 264, 180, view).left, view.right - POP_EDGE - 264);
  const left = { left: 2, top: 100, right: 40, bottom: 128 };
  assert.equal(popAt(left, 264, 180, view).left, POP_EDGE);
  const wide = popAt(seg, 384, 180, view);
  assert.equal(wide.left, POP_EDGE);
  const tall = popAt({ left: 100, top: 380, right: 180, bottom: 408 }, 200, 700, view);
  assert.equal(tall.top, view.bottom - POP_EDGE - 700);
});

test('the color target is one labeled segmented group with live previews', () => {
  const tools = read('about/BlockTools.tsx');
  assert.match(tools, /id=\{id\('color-target'\)\}\s+label="color"\s+labeled/);
  assert.match(tools, /className="w-full"/);
  assert.match(tools, /const chipId = \(chip: Chip\) => id\(`color-\$\{chip\}-chip`\)/);
  assert.match(tools, /open=\{picking\}/);
  assert.match(tools, /aria: colorAria\(chip, value, none\)/);
  assert.match(tools, /'relative size-3\.5 shrink-0 overflow-hidden rounded-\[min\(var\(--r-control\),3px\)\] max-md:size-4'/);
  assert.match(tools, /text-\[10px\] font-extrabold/);
  assert.match(tools, /border-\[3px\]/);
  assert.match(tools, /after:bg-decrease/);
  const segmented = read('Segmented.tsx');
  assert.match(segmented, /aria-expanded=\{open === undefined \? undefined : open === o\.value\}/);
  assert.match(segmented, /role="radio"/);
  assert.match(segmented, /gap-1\.5 px-2/);
});

test('the color picker floats in a popover and never renders inline', () => {
  const tools = read('about/BlockTools.tsx');
  const style = tools.slice(tools.indexOf('const style = ('), tools.indexOf('const link = '));
  assert.match(style, /<ColorPop[\s\S]*?<ColorPick\s+bare[\s\S]*?<\/ColorPop>/);
  assert.equal(style.match(/<ColorPick\b/g)?.length, 1);
  assert.match(tools, /if \(chip === picking\) \{\s*setOpen\(false\);/);
  const pop = read('about/ColorPop.tsx');
  assert.match(pop, /createPortal\(/);
  assert.match(pop, /document\.body/);
  assert.match(pop, /fixed left-0 top-0 z-\[70\]/);
  assert.match(pop, /rounded-panel border border-primaryStroke bg-backgroundSecondary/);
  assert.match(pop, /addEventListener\('scroll', follow, true\)/);
  assert.match(pop, /visualViewport\?\.addEventListener\('resize', follow\)/);
  assert.match(pop, /new ResizeObserver\(follow\)/);
  assert.match(pop, /addEventListener\('pointerdown', outside, true\)/);
  assert.match(pop, /keep\.current\?\.contains\(e\.target\)/);
  assert.match(pop, /e\.key === 'Escape' && !shouldIgnore\(e\.nativeEvent\)\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*onClose\(true\);/);
  for (const src of [pop, tools, read('Segmented.tsx')]) assert.doesNotMatch(src, /shadow|ring-|\btitle=|<select|zIndex/);
});
