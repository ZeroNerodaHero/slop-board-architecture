import { createElement as h, type ReactElement, useId } from 'react';

export const BERRY_COLORS = {
  blue: '#4c8dff',
  purple: '#9b6bff',
  pink: '#ff5d9a',
  red: '#ff4b4b',
  yellow: '#ffc53d'
} as const;

const LEAF = '#3fcf7a';
const SHINE = 'rotate(-38)';

type Hue = keyof typeof BERRY_COLORS;
type Spot = readonly [x: number, y: number, r: number, hue: Hue, leaves: boolean];

const CLUSTER: readonly Spot[] = [
  [17.5, 20.5, 7.5, 'purple', false],
  [30.5, 20.5, 7.5, 'pink', false],
  [12.5, 32, 7, 'blue', false],
  [35.5, 32, 7, 'yellow', false],
  [24, 33, 8.5, 'red', false]
];

const TILE_W = 360;
const TILE_H = 136;

const WALL: readonly Spot[] = [
  [20, 22, 9, 'pink', true],
  [36, 30, 7, 'purple', false],
  [78, 62, 11, 'blue', true],
  [96, 70, 7, 'yellow', false],
  [140, 24, 8, 'red', true],
  [186, 58, 10, 'purple', true],
  [204, 70, 6, 'pink', false],
  [50, 96, 8, 'yellow', true],
  [128, 104, 9, 'pink', false],
  [146, 98, 6, 'blue', false],
  [222, 112, 7, 'red', false],
  [10, 118, 6, 'blue', false],
  [110, 40, 4, 'yellow', false],
  [170, 128, 4, 'red', false],
  [64, 14, 4, 'blue', false],
  [236, 20, 5, 'yellow', false],
  [264, 44, 9, 'red', true],
  [292, 92, 7, 'pink', false],
  [318, 26, 6, 'blue', false],
  [338, 78, 10, 'yellow', true],
  [272, 122, 5, 'purple', false],
  [350, 124, 6, 'pink', false],
  [302, 10, 4, 'purple', false]
];

const WRAPPED: readonly Spot[] = WALL.flatMap(([x, y, r, hue, leaves]) => {
  const reach = r + 4;
  const xs = [0, x - reach < 0 ? TILE_W : 0, x + reach > TILE_W ? -TILE_W : 0].filter((dx, i) => i === 0 || dx !== 0);
  const ys = [0, y - reach * 1.6 < 0 ? TILE_H : 0, y + reach > TILE_H ? -TILE_H : 0].filter((dy, i) => i === 0 || dy !== 0);
  return xs.flatMap((dx) => ys.map((dy): Spot => [x + dx, y + dy, r, hue, leaves]));
});

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function leafPath(s: number): string {
  const a = round(3 * s);
  const b = round(8 * s);
  const c = round(10 * s);
  return 'M0 0C' + a + ' ' + -a + ' ' + b + ' ' + -a + ' ' + c + ' 0C' + b + ' ' + a + ' ' + a + ' ' + a + ' 0 0Z';
}

function leaf(key: string, x: number, y: number, turn: number, s: number, edge: number): ReactElement {
  return h('path', {
    key,
    d: leafPath(s),
    transform: 'translate(' + round(x) + ' ' + round(y) + ') rotate(' + turn + ')',
    fill: LEAF,
    stroke: 'currentColor',
    strokeWidth: edge,
    strokeLinejoin: 'round'
  });
}

function berry(key: string, [x, y, r, hue, leaves]: Spot, edge: number): ReactElement {
  const top = round(y - r * 0.92);
  return h(
    'g',
    { key },
    leaves && leaf('l', x, top, -40, r * 0.09, 1),
    leaves && leaf('r', x, top, -140, r * 0.09, 1),
    h('circle', { cx: x, cy: y, r, fill: BERRY_COLORS[hue], stroke: 'currentColor', strokeWidth: edge, 'data-berry': hue }),
    h(
      'g',
      { transform: 'translate(' + round(x - r * 0.36) + ' ' + round(y - r * 0.38) + ')' },
      h('ellipse', { rx: round(r * 0.3), ry: round(r * 0.19), transform: SHINE, fill: '#ffffff', fillOpacity: 0.75 })
    )
  );
}

export function BerryCluster({ color, className }: { color: string; className?: string }): ReactElement {
  return h(
    'svg',
    { viewBox: '0 0 48 48', 'aria-hidden': true, focusable: false, 'data-fallback': 'berries', className, style: { color } },
    h('rect', { width: 48, height: 48, fill: 'currentColor' }),
    h(
      'g',
      { transform: 'translate(24 25) scale(0.86) translate(-24 -22)' },
      h('path', { d: 'M24 14.5V9.5', stroke: LEAF, strokeWidth: 1.8, strokeLinecap: 'round', fill: 'none' }),
      leaf('a', 24, 10.5, -160, 0.85, 1.2),
      leaf('b', 24, 10.5, -20, 0.85, 1.2),
      CLUSTER.map((spot, i) => berry('c' + i, spot, 1.6))
    )
  );
}

export function BerryWall({ color, className }: { color: string; className?: string }): ReactElement {
  const id = 'berries-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return h(
    'svg',
    { 'aria-hidden': true, focusable: false, 'data-fallback': 'berry-wall', className, style: { color } },
    h('defs', null, h('pattern', { id, width: TILE_W, height: TILE_H, patternUnits: 'userSpaceOnUse' }, WRAPPED.map((spot, i) => berry('w' + i, spot, 1.6)))),
    h('rect', { width: '100%', height: '100%', fill: 'currentColor' }),
    h('rect', { width: '100%', height: '100%', fill: 'url(#' + id + ')', opacity: 0.85 })
  );
}
