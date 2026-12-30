import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pageOf } from './fake-editor.ts';

const { SIZES } = await import('../src/shared-components/about/drawing-cost.ts');
const { pastedSizes, sizesBetween } = await import('../src/shared-components/about/typed-size.ts');

const pixels = (from: number, sizes: readonly string[]) => sizes.reduce((px, size) => ((SIZES[size] ?? 1) > 1 ? Math.min(px * (SIZES[size] ?? 1), 128) : px * (SIZES[size] ?? 1)), from);

test('the pixels the browser wrote are named as sizes that draw the same', () => {
  const names = Object.keys(SIZES);
  const chains = names.flatMap((a) => [[a], ...names.flatMap((b) => [[a, b], ...names.map((c) => [a, b, c])])]);
  assert.equal(chains.length, 155);
  for (const base of [14, 16, 17.5])
    for (const chain of chains) {
      const px = pixels(base, chain);
      const found = sizesBetween(base, px, 128);
      assert.ok(found && found.length <= chain.length, `${base} ${chain}`);
      assert.ok(Math.abs(pixels(base, found) - px) < px * 0.004, `${base} ${chain} is ${found}`);
    }
});

test('one size is one mark, the larger of two comes first', () => {
  assert.deepEqual(sizesBetween(14, 17.5, 128), ['lg']);
  assert.deepEqual(sizesBetween(14, 24.5, 128), ['2xl', 'sm']);
  assert.deepEqual(sizesBetween(14, 21.875, 128), ['lg', 'lg']);
  assert.deepEqual(sizesBetween(64, 128, 128), ['2xl']);
});

test('the same pixels or pixels of no size name nothing', () => {
  assert.deepEqual(sizesBetween(14, 14, 128), []);
  assert.equal(sizesBetween(14, 15, 128), null);
  assert.equal(sizesBetween(14, 300, 128), null);
});

test('the size mark of a paste is out while the paste is undone, and the same one comes back', () => {
  const root = pageOf('<p>one</p><p><strong><span data-size="lg">two</span></strong></p>');
  const [line, strong, span] = root.querySelectorAll('p,strong,span').slice(1);
  const style = { fontSize: '', removeProperty: () => (style.fontSize = '') };
  Object.assign(strong!, { style });
  const box = root as unknown as HTMLElement;
  const pastes = pastedSizes();
  assert.equal(pastes.takeOff(box), false);
  pastes.note(box, [{ el: strong, px: '17.5px', spans: [span] } as never]);
  assert.equal(pastes.takeOff(box), true);
  assert.equal(root.innerHTML, '<p>one</p><p><strong>two</strong></p>');
  assert.equal(style.fontSize, '17.5px');
  strong!.remove();
  assert.equal(pastes.putOn(box), false);
  line!.append(strong!);
  assert.equal(pastes.putOn(box), true);
  assert.equal(root.innerHTML, '<p>one</p><p><strong><span data-size="lg">two</span></strong></p>');
  assert.equal(root.querySelector('span'), span);
  assert.equal(style.fontSize, '');
  pastes.takeRest(box, false);
  assert.equal(root.innerHTML, '<p>one</p><p><strong>two</strong></p>');
  assert.equal(pastes.putOn(box), true);
  assert.equal(root.innerHTML, '<p>one</p><p><strong><span data-size="lg">two</span></strong></p>');
});
