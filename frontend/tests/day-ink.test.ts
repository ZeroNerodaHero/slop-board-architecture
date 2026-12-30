import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { contrast, DAY_INK_VAR, PICTURE_INK_VAR, PLAY_INK_VAR, PRESETS, READABLE, type RGB, schemeOf, toCssVars } from '../src/infra/theme.ts';

const three = (value: string | undefined) => (value ?? '').split(' ').map(Number) as RGB;

test('the day names of a painted schedule read on their row in every light theme and stay white in every dark one', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const vars = toCssVars(p);
    if (schemeOf(p) === 'dark') {
      assert.deepEqual([vars[DAY_INK_VAR], vars[PICTURE_INK_VAR]], ['255 255 255', '255 255 255'], name);
      continue;
    }
    assert.deepEqual([three(vars[DAY_INK_VAR]), three(vars[PICTURE_INK_VAR])], [p.textSecondary, p.textPrimary], name);
    assert.ok(contrast(three(vars[DAY_INK_VAR]), p.backgroundSecondary) >= READABLE, name);
    assert.ok(contrast(three(vars[PICTURE_INK_VAR]), p.backgroundTertiary) >= READABLE, name);
  }
});

test('the controls of a painted block read on their own ground in every light theme and stay white in every dark one', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const vars = toCssVars(p);
    if (schemeOf(p) === 'dark') {
      assert.equal(vars[PLAY_INK_VAR], '255 255 255', name);
      continue;
    }
    assert.deepEqual(three(vars[PLAY_INK_VAR]), p.primaryColor, name);
    for (const [ink, ground] of [[PLAY_INK_VAR, p.background], [DAY_INK_VAR, p.background], [PICTURE_INK_VAR, p.background], [PICTURE_INK_VAR, p.backgroundSecondary]] as const) assert.ok(contrast(three(vars[ink]), ground) >= READABLE, `${name} ${ink}`);
  }
});

test('the inks are there before a theme is read', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  for (const ink of [DAY_INK_VAR, PLAY_INK_VAR]) assert.ok(css.includes(`${ink}: ${toCssVars(PRESETS.dark)[ink]};`), ink);
});
