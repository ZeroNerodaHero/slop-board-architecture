import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contrast, contrastWords, customThemeOf, customToKeep, DARK, LIGHT, parseHex } from '../src/infra/theme.ts';

test('hex input takes six or three digits with or without a hash', () => {
  assert.equal(parseHex('4F8BFF'), '#4f8bff');
  assert.equal(parseHex('#1c1418'), '#1c1418');
  assert.equal(parseHex(' fff '), '#ffffff');
  assert.equal(parseHex('#a1b'), '#aa11bb');
});

test('anything else is not a colour', () => {
  for (const raw of ['', '#', '12', '1234', '12345', '1234567', 'ggg', '#zzzzzz', '##fff', 'red']) assert.equal(parseHex(raw), null);
});

test('contrast reads as a sentence', () => {
  assert.deepEqual(contrastWords(contrast(DARK.textPrimary, DARK.background)), { text: '17.0:1 · reads well', readable: true });
  assert.deepEqual(contrastWords(contrast(LIGHT.textPrimary, LIGHT.background)), { text: '18.6:1 · reads well', readable: true });
  assert.deepEqual(contrastWords(4.5), { text: '4.5:1 · reads well', readable: true });
  assert.deepEqual(contrastWords(4.46), { text: '4.5:1 · hard to read', readable: false });
  assert.deepEqual(contrastWords(1.3), { text: '1.3:1 · hard to read', readable: false });
});

test('a saved custom theme comes back as it was', () => {
  const saved = { kind: 'custom', background: '#ff0000', accent: '#4f8bff', text: null };
  assert.deepEqual(customThemeOf(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(customThemeOf({ ...saved, text: '#ffffff', extra: 1 }), { ...saved, text: '#ffffff' });
});

test('a broken saved custom theme is ignored', () => {
  const broken = [
    null,
    undefined,
    'custom',
    1,
    {},
    { kind: 'preset', name: 'light' },
    { kind: 'custom', background: 'red', accent: '#4f8bff', text: null },
    { kind: 'custom', background: '#ff0000', accent: '#4f8bff' }
  ];
  for (const raw of broken) assert.equal(customThemeOf(raw), null);
});

test('switching theme keeps the custom colours to come back to', () => {
  const mine = { kind: 'custom', background: '#ff0000', accent: '#4f8bff', text: null };
  const newer = { ...mine, accent: '#00ff00' };
  const light = { kind: 'preset', name: 'light' };
  const dark = { kind: 'preset', name: 'dark' };
  assert.deepEqual(customToKeep(mine, light), mine);
  assert.deepEqual(customToKeep(mine, newer), newer);
  assert.deepEqual(customToKeep(light, newer), newer);
  assert.equal(customToKeep(light, dark), null);
});
