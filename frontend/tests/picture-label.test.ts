import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { contrast, PICTURE_CAP_VAR, PICTURE_INK_VAR, PICTURE_SHARE, PICTURE_VEIL_VAR, PRESETS, type RGB, READABLE, rgb, toCssVars } from '../src/infra/theme.ts';

const label = readFileSync(new URL('../src/shared-components/PictureLabel.tsx', import.meta.url), 'utf8');
const CAP = Number(/bg-\[rgb\((\d+)_\1_\1\)\]/.exec(label)?.[1]);
const VEILS = [...label.matchAll(/max\(([\d.]+),var\(--picture-veil\)\)/g)].map((m) => Number(m[1]));
const three = (value: string | undefined): RGB => {
  const [r = 0, g = 0, b = 0] = String(value).split(' ').map(Number);
  return [r, g, b];
};
const veiled = (over: RGB, under: RGB, share: number): RGB => rgb(...(over.map((v, i) => v * share + under[i]! * (1 - share)) as RGB));
const capped = (c: RGB): RGB => c.map((v) => Math.min(v, CAP)) as RGB;

test('a word over a picked file reads on every preset, whatever the picture', () => {
  assert.deepEqual(VEILS, Object.values(PICTURE_SHARE));
  for (const [name, p] of Object.entries(PRESETS)) {
    const vars = toCssVars(p);
    const ink = three(vars[PICTURE_INK_VAR]);
    for (const veil of ['thin', 'thick'] as const) {
      const share = Math.max(PICTURE_SHARE[veil], Number(vars[PICTURE_VEIL_VAR]));
      for (const under of [p.backgroundTertiary, [255, 255, 255], [0, 0, 0], [255, 255, 0], [0, 0, 255], [128, 128, 128]] as RGB[]) {
        const back = veiled(p.background, under, share);
        const got = contrast(ink, vars[PICTURE_CAP_VAR[veil]] === 'block' ? capped(back) : back);
        assert.ok(got >= READABLE, `${name} ${veil} over ${under}: ${got.toFixed(2)}`);
      }
    }
  }
});

test('the dark theme keeps its white word and its veil', () => {
  const vars = toCssVars(PRESETS.dark);
  assert.equal(vars[PICTURE_INK_VAR], '255 255 255');
  assert.equal(vars[PICTURE_VEIL_VAR], '0');
  assert.equal(vars[PICTURE_CAP_VAR.thin], 'block');
  assert.equal(vars[PICTURE_CAP_VAR.thick], 'none');
});

test('a page before its theme loads has the dark values', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  const vars = toCssVars(PRESETS.dark);
  for (const name of [PICTURE_INK_VAR, PICTURE_VEIL_VAR, ...Object.values(PICTURE_CAP_VAR)]) assert.ok(css.includes(`${name}: ${vars[name]};`), name);
});
