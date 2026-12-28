import assert from 'node:assert/strict';
import { test } from 'node:test';

import { drawDrawer, keepUnderDrawers } from '../src/infra/drawers.ts';

interface Fake {
  style: { zIndex: string };
  parentElement: Fake | null;
  order: number;
  contains: (other: Fake | null) => boolean;
  closest: () => null;
  compareDocumentPosition: (other: Fake) => number;
}

let made = 0;
const element = (z = 'auto', parentElement: Fake | null = null): Fake => {
  const own: Fake = {
    style: { zIndex: z },
    parentElement,
    order: made++,
    contains: (other) => !!other && (other === own || own.contains(other.parentElement)),
    closest: () => null,
    compareDocumentPosition: (other) => (other.order > own.order ? 4 : 2)
  };
  return own;
};
Object.assign(globalThis, { Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, getComputedStyle: (el: Fake) => el.style });

const label = (owner: Fake) => {
  const el = element('');
  return { el, stop: keepUnderDrawers(el as unknown as HTMLElement, owner as unknown as Element) };
};
const draw = (drawer: Fake) => drawDrawer(drawer as unknown as Element);

test('a label of the page goes under a drawer for as long as the drawer is drawn', () => {
  const { el, stop } = label(element('30', element()));
  assert.equal(el.style.zIndex, '');
  const gone = draw(element('50'));
  assert.equal(el.style.zIndex, '49');
  gone();
  assert.equal(el.style.zIndex, '');
  stop();
});

test('a label that comes up while a drawer is drawn starts under it', () => {
  const gone = draw(element('50'));
  const { el, stop } = label(element());
  assert.equal(el.style.zIndex, '49');
  stop();
  gone();
  assert.equal(el.style.zIndex, '49');
});

test('a label of the drawer itself and of a window above it stays on top', () => {
  const drawer = element('50');
  const labels = [element('auto', element('1', drawer)), element('auto', element('51')), element('auto', element('70'))].map(label);
  const gone = draw(drawer);
  for (const { el } of labels) assert.equal(el.style.zIndex, '');
  gone();
  for (const { stop } of labels) stop();
});

test('a window under the drawer, or before it at the same height, takes its label along', () => {
  const under = [element('auto', element('50')), element('auto', element('51'))].map(label);
  const drawer = element('51');
  const over = label(element('auto', element('51')));
  const gone = draw(drawer);
  for (const { el } of under) assert.equal(el.style.zIndex, '49');
  assert.equal(over.el.style.zIndex, '');
  gone();
  for (const { stop } of [...under, over]) stop();
});
