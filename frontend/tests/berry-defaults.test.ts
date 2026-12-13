import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

import { DEFAULT_GROUP_NAME, previewGroupName } from '../src/infra/group-defaults.ts';
import { BERRY_COLORS, BerryCluster, BerryWall } from '../src/shared-components/berries.ts';

const HUES = Object.keys(BERRY_COLORS);

function huesIn(html: string): Set<string> {
  return new Set([...html.matchAll(/data-berry="([a-z]+)"/g)].map((m) => m[1]));
}

test('a group with no picture gets the berry cluster in every berry color', () => {
  const html = renderToString(createElement(BerryCluster, { color: '#5865f2', className: 'block h-full w-full' }));
  assert.match(html, /^<svg[^>]*data-fallback="berries"/);
  assert.match(html, /color:#5865f2/);
  assert.deepEqual([...huesIn(html)].sort(), [...HUES].sort());
  assert.doesNotMatch(html, /<title|filter|<text|<!--/);
});

test('a group with no banner gets the tiled berry wall in many colors', () => {
  const html = renderToString(createElement(BerryWall, { color: '#1e1f22', className: 'block h-full w-full' }));
  assert.match(html, /data-fallback="berry-wall"/);
  const id = html.match(/<pattern id="([^"]+)"/)?.[1];
  assert.ok(id);
  assert.ok(html.includes('url(#' + id + ')'));
  assert.deepEqual([...huesIn(html)].sort(), [...HUES].sort());
  assert.doesNotMatch(html, /<title|filter|<text|<!--/);
});

test('two berry walls on one page do not share a pattern id', () => {
  const html = renderToString(createElement('div', null, createElement(BerryWall, { color: '#000' }), createElement(BerryWall, { color: '#fff' })));
  const ids = [...html.matchAll(/<pattern id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test('an unnamed group previews as frens', () => {
  assert.equal(DEFAULT_GROUP_NAME, 'frens');
  assert.equal(previewGroupName(''), 'frens');
  assert.equal(previewGroupName('cats'), 'cats');
});
