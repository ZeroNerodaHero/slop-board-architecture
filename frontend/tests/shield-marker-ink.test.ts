import assert from 'node:assert/strict';
import { test } from 'node:test';

import { INCREASE_INK_VAR, PRESETS, toCssVars } from '../src/infra/theme.ts';

type RGB = readonly [number, number, number];
const lin = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const lum = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a: RGB, b: RGB) => {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const mix = (f: RGB, b: RGB, t: number): RGB => [f[0] * t + b[0] * (1 - t), f[1] * t + b[1] * (1 - t), f[2] * t + b[2] * (1 - t)];

test('the shield on pill text reads at 4.5:1 or better on every preset', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const ink = Number.parseFloat(toCssVars(p)[INCREASE_INK_VAR]) / 100;
    const text = mix(p.increase, [0, 0, 0], ink);
    for (const bg of [p.background, p.backgroundSecondary]) {
      const r = ratio(text, mix(p.increase, bg, 0.12));
      assert.ok(r >= 4.5, name + ' ' + r.toFixed(2));
    }
  }
});

test('paper darkens the green ink and dark keeps it', () => {
  assert.equal(toCssVars(PRESETS.paper)[INCREASE_INK_VAR], '70%');
  assert.equal(toCssVars(PRESETS.dark)[INCREASE_INK_VAR], '100%');
});
