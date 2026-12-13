import assert from 'node:assert/strict';
import { test } from 'node:test';

import fs from 'node:fs';
import path from 'node:path';

import { canLess, canMore, clampStep, stepTo } from '../src/shared-components/about/step.ts';

const tools = fs.readFileSync(path.join(import.meta.dirname, '../src/shared-components/about/BlockTools.tsx'), 'utf8');
const stepper = tools.slice(tools.indexOf('function Stepper('), tools.indexOf('function SizeBox('));

test('stepper buttons step by one and clamp to 1..max', () => {
  assert.match(stepper, /aria-label=\{`less \$\{word\}`\}[^>]*onClick=\{\(\) => set\(value - 1\)\}/);
  assert.match(stepper, /aria-label=\{`more \$\{word\}`\}[^>]*onClick=\{\(\) => set\(value \+ 1\)\}/);
  assert.match(stepper, /const set = \(n: number\) => onChange\(clampStep\(n, max\)\)/);
  assert.equal(clampStep(5 + 1, 16), 6);
  assert.equal(clampStep(5 - 1, 16), 4);
  assert.equal(clampStep(1 - 1, 16), 1);
  assert.equal(clampStep(16 + 1, 16), 16);
});

test('stepper keys move the value and stay in range', () => {
  assert.match(stepper, /role="spinbutton"/);
  assert.match(stepper, /onKeyDown=\{onKeyDown\}/);
  assert.equal(stepTo('ArrowUp', 5, 16), 6);
  assert.equal(stepTo('ArrowDown', 5, 16), 4);
  assert.equal(stepTo('PageUp', 5, 16), 16);
  assert.equal(stepTo('PageDown', 5, 16), 1);
  assert.equal(stepTo('ArrowDown', 1, 16), 1);
  assert.equal(stepTo('ArrowUp', 16, 16), 16);
  assert.equal(stepTo('Enter', 5, 16), null);
  assert.equal(stepTo('a', 5, 16), null);
});

test('stepper disables less at 1 and more at max', () => {
  assert.match(stepper, /disabled=\{!canLess\(value\)\}/);
  assert.match(stepper, /disabled=\{!canMore\(value, max\)\}/);
  assert.match(tools, /const STEP =\s*'[^']*disabled:opacity-40[^']*active:scale-\[0\.97\]|const STEP =\s*'[^']*active:scale-\[0\.97\][^']*disabled:opacity-40/);
  assert.equal(canLess(1), false);
  assert.equal(canLess(2), true);
  assert.equal(canMore(16, 16), false);
  assert.equal(canMore(15, 16), true);
  assert.equal(canMore(1, 1), false);
});

test('stepper uses minus and plus with lowercase tooltips and no arrows', () => {
  assert.match(stepper, /<RiSubtractLine size=\{14\} aria-hidden \/>/);
  assert.match(stepper, /<RiAddLine size=\{14\} aria-hidden \/>/);
  assert.match(stepper, /<Tooltip content=\{`less \$\{word\}`\}>/);
  assert.match(stepper, /<Tooltip content=\{`more \$\{word\}`\}>/);
  assert.match(tools, /word="width"/);
  assert.match(tools, /word="height"/);
  assert.doesNotMatch(tools, /function Spin\(|RiArrowUpSFill|RiArrowDownSFill|title=/);
});

test('link and size sit in the footer above duplicate and delete', () => {
  const footer = tools.slice(tools.indexOf('id="about-block-footer"'));
  assert.match(footer, /className=\{cn\(SECTION, 'mt-auto'\)\}/);
  const link = footer.indexOf("label=\"link\"");
  const size = footer.indexOf("label=\"size\"");
  const actions = footer.indexOf('id="about-block-actions"');
  assert.ok(link > 0 && size > link && actions > size);
  const style = tools.slice(tools.indexOf('const style = ('), tools.indexOf('const link = '));
  assert.doesNotMatch(style, /LinkInput|SizeBox/);
});
