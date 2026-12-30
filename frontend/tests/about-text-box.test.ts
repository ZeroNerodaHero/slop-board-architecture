import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  type AboutBlock,
  type AboutPage,
  PAD_DEFAULT,
  PAD_MAX,
  PAD_MIN,
  PAD_STEP,
  VALIGNS,
  blankBlock,
  blockPx,
  padOf,
  sideOf,
  textFit,
  valignOf,
  wireBlock,
  withBox,
  withCols
} from '../src/infra/about-blocks.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
const side = (px: number) => `min(${px}px, var(--most-side, ${px}px))`;
const classes = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

test('vertical align puts the grow spacer on the right side', () => {
  const top = classes(textFit({ valign: 'top' }).className);
  const middle = classes(textFit({ valign: 'middle' }).className);
  const bottom = classes(textFit({ valign: 'bottom' }).className);
  for (const c of [top, middle, bottom]) {
    assert.ok(c.has('gap-0'));
    assert.ok(c.has("before:content-['']") && c.has("after:content-['']"));
    assert.ok(c.has('before:min-h-[var(--fit-min)]') && c.has('after:min-h-[var(--fit-min)]'));
    assert.ok(c.has('before:flex-[1_1_0px]') && c.has('after:flex-[1_1_0px]'));
  }
  assert.ok(top.has('before:max-h-[var(--fit-y)]') && !top.has('after:max-h-[var(--fit-y)]'));
  assert.ok(!middle.has('before:max-h-[var(--fit-y)]') && !middle.has('after:max-h-[var(--fit-y)]'));
  assert.ok(bottom.has('after:max-h-[var(--fit-y)]') && !bottom.has('before:max-h-[var(--fit-y)]'));
});

test('vertical padding gives way before the block grows, so edit and view boxes match', () => {
  for (let pad = 0; pad <= 48; pad += 4) {
    const f = textFit({ pad });
    const y = parseInt(f.style['--fit-y'], 10);
    const min = parseInt(f.style['--fit-min'], 10);
    assert.equal(f.style.padding, `0px min(${pad}px, max(0px, calc((100% - 30px) / 2)))`);
    assert.equal(f.style['--side'], side(pad));
    assert.equal(min, Math.min(y, 4));
    assert.equal(f.band, `${f.style['--fit-y']} ${side(pad)}`);
  }
});

test('padding moves only the content box, never the block', () => {
  const fits = [0, 4, 12, 24, 48].map((pad) => textFit({ valign: 'middle', pad }));
  assert.equal(new Set(fits.map((f) => f.className)).size, 1);
  assert.deepEqual(
    fits.map((f) => f.style.padding),
    [0, 4, 12, 24, 48].map((pad) => `0px min(${pad}px, max(0px, calc((100% - 30px) / 2)))`)
  );
  assert.deepEqual(
    fits.map((f) => f.style['--fit-y']),
    ['0px', '0px', '8px', '20px', '44px']
  );
  assert.deepEqual(
    fits.map((f) => f.band),
    [`0px ${side(0)}`, `0px ${side(4)}`, `8px ${side(12)}`, `20px ${side(24)}`, `44px ${side(48)}`]
  );
  assert.deepEqual(
    fits.map((f) => f.inset),
    ([[0, 0], [0, 4], [5, 12], [17, 24], [41, 48]] as const).map(([y, x]) => `${y}px max(0px, calc(${side(x)} - 3px))`)
  );
  const view = src('shared-components/about/BlockView.tsx');
  assert.match(view, /style=\{\{ \.\.\.style, \.\.\.fit\?\.style, \.\.\.paint\.style \}\}/);
  assert.match(view, /pad && b\.fill !== 'none' && !fit && 'p-3'/);
  assert.match(view, /'relative flex h-full min-w-0 flex-col gap-2'/);
  assert.match(view, /const fit = b\.fill !== 'none' \? textFit\(b\) : undefined;/);
  assert.match(view, /guide=\{Boolean\(ink\?\.editable\)\}/);
});

test('the padding guide stays clear of the text and inside the block', () => {
  for (let pad = 0; pad <= 48; pad += 4) {
    const f = textFit({ pad });
    const [iy, py] = [f.inset, f.band].map((v) => parseInt(v, 10)) as [number, number];
    assert.ok(iy >= 0 && iy <= py);
    if (py >= 3) assert.equal(py - iy, 3);
    assert.equal(f.inset, `${iy}px max(0px, calc(${side(pad)} - 3px))`);
    assert.equal(f.band, `${py}px ${side(pad)}`);
  }
});

test('the padding guide is a dashed see-through overlay while editing', () => {
  const view = src('shared-components/about/BlockView.tsx');
  const guide = /<span\s+aria-hidden\s+data-pad-guide=""[\s\S]*?\/>/.exec(view)?.[0] ?? '';
  assert.ok(guide);
  assert.match(guide, /style=\{\{ inset: fit\.inset \}\}/);
  assert.match(guide, /pointer-events-none absolute border border-dashed border-primaryBlue\/50 soft:rounded-sm bubble:rounded-sm/);
  assert.doesNotMatch(guide, /shadow|ring|z-|zIndex|rounded-control|rounded-card/);
  const band = /<span\s+aria-hidden\s+data-pad-band=""[\s\S]*?\/>/.exec(view)?.[0] ?? '';
  assert.ok(band);
  assert.match(band, /style=\{\{ borderWidth: fit\.band \}\}/);
  assert.match(band, /pointer-events-none absolute inset-0 rounded-\[inherit\] border-solid border-primaryBlue\/\[0\.06\]/);
  assert.doesNotMatch(band, /shadow|ring|z-|zIndex/);
  assert.match(view, /\{guide && fit && \(/);
});

test('today’s centered text keeps its place at the defaults', () => {
  const b = blankBlock('text');
  assert.equal(b.valign, 'middle');
  assert.equal(b.pad, PAD_DEFAULT);
  assert.equal(PAD_DEFAULT, 12);
  assert.equal(textFit(b).band, `8px ${side(12)}`);
  assert.deepEqual([textFit(b).style['--fit-y'], textFit(b).style['--fit-min']], ['8px', '4px']);
});

test('a missing or bad vertical align or padding reads as the default', () => {
  assert.equal(valignOf(undefined), 'middle');
  assert.equal(valignOf('center'), 'middle');
  assert.equal(valignOf('TOP'), 'middle');
  for (const v of VALIGNS) assert.equal(valignOf(v), v);
  assert.equal(padOf(undefined), PAD_DEFAULT);
  assert.equal(padOf(null), PAD_DEFAULT);
  assert.equal(padOf('20'), PAD_DEFAULT);
  assert.equal(padOf(Number.NaN), PAD_DEFAULT);
  assert.equal(padOf(-4), PAD_MIN);
  assert.equal(padOf(99), PAD_MAX);
  assert.equal(padOf(Number.POSITIVE_INFINITY), PAD_DEFAULT);
  assert.equal(padOf(13.6), 14);
  assert.equal(padOf(0), 0);
  const old = { ...blankBlock('text', { md: 'hi' }) } as Partial<AboutBlock>;
  delete old.valign;
  delete old.pad;
  assert.deepEqual([withBox(old).valign, withBox(old).pad], ['middle', 12]);
  const page = withCols({ blocks: [old, { ...old, valign: 'sideways', pad: 400 }, { ...old, valign: 'bottom', pad: 0 }] } as unknown as AboutPage);
  assert.deepEqual(
    page.blocks.map((b) => [b.valign, b.pad]),
    [
      ['middle', 12],
      ['middle', 48],
      ['bottom', 0]
    ]
  );
  const wired = wireBlock({ ...blankBlock('text'), valign: 'nope' as AboutBlock['valign'], pad: -3.2 });
  assert.deepEqual([wired.valign, wired.pad], ['middle', 0]);
});

test('the padding range matches the server', () => {
  const rs = readFileSync(join(import.meta.dirname, '../../api/src/about_blocks.rs'), 'utf8');
  assert.equal(Number(/const PAD_MAX: i64 = (\d+);/.exec(rs)?.[1]), PAD_MAX);
  assert.equal(Number(/const PAD_DEFAULT: i64 = (\d+);/.exec(rs)?.[1]), PAD_DEFAULT);
  assert.equal(/const VALIGNS: \[&str; 3\] = \[(.*)\];/.exec(rs)?.[1], VALIGNS.map((v) => `"${v}"`).join(', '));
  assert.deepEqual([PAD_MIN, PAD_STEP], [0, 4]);
});

test('text settings show vertical align and a padding stepper', () => {
  const tools = src('shared-components/about/BlockTools.tsx');
  assert.match(tools, /id=\{id\('valign'\)\}\s+label="vertical align"/);
  assert.match(tools, /VALIGNS\.map\(\(v\) => \(\{ value: v, label: v, icon: VALIGN_ICON\[v\] \}\)\)/);
  for (const icon of ['RiAlignTop', 'RiAlignVertically', 'RiAlignBottom']) assert.match(tools, new RegExp(`<${icon} size=\\{15\\} aria-hidden />`));
  assert.match(tools, /role="group" aria-label="padding"/);
  assert.match(tools, /word="padding"/);
  assert.match(tools, /step=\{PAD_STEP\}/);
  assert.match(tools, /b\.kind === 'text' && \(/);
  assert.doesNotMatch(tools, /type="range"|\btitle=|<select|shadow|ring-|zIndex/);
});

test('a narrow text block takes from its side padding until 28 px are left for the words', () => {
  const text = (pad: number) => blankBlock('text', { pad });
  const words = (pad: number, wide: number) => wide - 2 - 2 * sideOf(text(pad), wide);
  for (let pad = 0; pad <= 48; pad += 4)
    for (let wide = 20; wide <= 300; wide += 0.5) {
      const own = wide - 2 - 2 * pad;
      if (own >= 28 || pad === 0) assert.equal(sideOf(text(pad), wide), pad);
      else assert.equal(words(pad, wide), Math.min(28, wide - 2));
    }
  assert.equal(sideOf({ ...text(48), kind: 'quote' }, 55), 48);
  assert.equal(sideOf({ ...text(48), fill: 'none' }, 55), 48);
  assert.deepEqual([blockPx(1000, 16, 1), blockPx(1000, 16, 16), blockPx(390, 1, 1)], [55, 1000, 390]);
});
