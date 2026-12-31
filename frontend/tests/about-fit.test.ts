import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type AboutBlock, biggest, BLOCK_KINDS, fits, rescaled } from '../src/infra/about-blocks.ts';
import { asSaved, clips, drawnOf, growsHereOnly, NONE_TALLER, onlyMoves, regridded, sameTaller, split } from '../src/infra/about-fit.ts';

const block = (id: string, col: number, row: number, w: number, h: number) => ({ id, kind: 'text', col, row, w, h }) as unknown as AboutBlock;
const heights = (list: AboutBlock[]) => list.map((b) => b.h).join();

test('a box is drawn taller and the saved list stays as it was', () => {
  const saved = [block('a', 1, 1, 8, 4), block('b', 9, 1, 8, 4)];
  const drawn = drawnOf(saved, 16, new Map([['a', 6]]));
  assert.equal(heights(drawn), '6,4');
  assert.equal(heights(saved), '4,4');
  assert.equal(drawn[1], saved[1]);
});

test('with nothing taller the saved list itself is drawn', () => {
  const saved = [block('a', 1, 1, 8, 4)];
  for (const taller of [NONE_TALLER, new Map([['a', 4]]), new Map([['a', 2]]), new Map([['gone', 9]])]) assert.equal(drawnOf(saved, 16, taller), saved);
});

test('a taller box never covers the one below, also when that one moved up since', () => {
  const taller = new Map([
    ['a', 9],
    ['b', 9]
  ]);
  for (const row of [5, 6, 8]) {
    const drawn = drawnOf([block('a', 1, 1, 8, 4), block('b', 4, row, 8, 4)], 16, taller);
    assert.equal(drawn[0]!.h, row - 1);
    for (const b of drawn) assert.ok(fits(drawn, b, 16, b.id));
  }
});

test('only the block the person changed is saved taller', () => {
  const need = new Map([
    ['a', 6],
    ['b', 7]
  ]);
  const { saved, drawn } = split(need, new Set(['b', 'c']));
  assert.deepEqual([...saved], [['b', 7]]);
  assert.deepEqual([...drawn], [['a', 6]]);
});

test('a move alone does not count as changing the block', () => {
  assert.ok(onlyMoves({ col: 2, row: 3 }));
  for (const part of [{ h: 3 }, { w: 3, col: 1 }, { md: 'x' }, { align: 'center' as const }]) assert.ok(!onlyMoves(part));
});

test('the same heights are the same', () => {
  assert.ok(sameTaller(new Map([['a', 1]]), new Map([['a', 1]])));
  assert.ok(!sameTaller(new Map([['a', 1]]), new Map([['b', 1]])));
  assert.ok(!sameTaller(new Map([['a', 1]]), NONE_TALLER));
});

test('a box the person sizes is no longer drawn taller, the others are', () => {
  const taller = new Map([
    ['a', 6],
    ['b', 5]
  ]);
  assert.deepEqual([...asSaved(taller, 'a')], [['b', 5]]);
  assert.equal(asSaved(taller, 'c'), taller);
});

test('a grid size change brings the saved sizes to the new grid, and shortens every block when they no longer fit', () => {
  const page = (n: number, h: number) => Array.from({ length: n * 2 }, (_, i) => block(`b${i}`, 1 + (i % 2) * 8, 1 + Math.floor(i / 2) * 7, 8, h));
  assert.deepEqual(new Set(regridded(page(4, 5), 16, 32).map((b) => b.h)), new Set([10]));
  const tall = regridded(page(22, 7), 16, 8);
  assert.equal(tall.length, 44);
  assert.ok(tall.every((b) => b.w === 4 && b.h === 3));
});

test('on a page with room a box keeps its free rows through the small grid and back', () => {
  const page = [block('left', 1, 1, 5, 3), block('mid', 6, 1, 4, 5), block('right', 10, 1, 7, 3), block('foot', 1, 20, 8, 2)];
  const small = regridded(page, 16, 8);
  const normal = regridded(small, 8, 16);
  for (const [name, blocks, cols] of [
    ['small', small, 8],
    ['normal', normal, 16]
  ] as const) {
    const mid = blocks.find((b) => b.id === 'mid')!;
    assert.ok(biggest(blocks, mid, cols).h >= mid.h * 3, `on the ${name} grid the box has no free row below, so its words are cut in the editor`);
    assert.deepEqual(new Set(blocks.slice(0, 3).map((b) => b.row)), new Set([1]));
  }
});

const said = (b: AboutBlock, words: number) => ({ ...b, md: Array(words).fill('garden').join(' ') });

test('a box made narrower on the small grid gets the free row its words need, and only then', () => {
  const page = [0, 1, 2].flatMap((r) => [block(`a${r}`, 1, 1 + r * 4, 5, 3), block(`b${r}`, 6, 1 + r * 4, 5, 3), block(`c${r}`, 11, 1 + r * 4, 6, 3)]);
  const rows = (list: AboutBlock[]) => regridded(list, 16, 8).map((b) => [b.col, b.row, b.w, b.h]);
  const at = (step: number) => [0, 1, 2].flatMap((r) => [[1, 1 + r * step, 3, 2], [4, 1 + r * step, 2, 2], [6, 1 + r * step, 3, 2]]);
  assert.deepEqual(rows(page.map((b) => said(b, 6))), at(3));
  assert.deepEqual(rows(page.map((b) => said(b, 2))), at(2));
});

test('a row with no free row below grows as one when a box in it got narrower', () => {
  const page = [0, 1].flatMap((r) => [3, 5, 3, 5].map((w, i) => said(block(`${r}${i}`, [1, 4, 9, 12][i]!, 1 + r * 4, w, 4), i === 1 ? 6 : 2)));
  assert.deepEqual(regridded(page, 16, 8).map((b) => [b.col, b.row, b.w, b.h]), [[1, 3], [4, 2]].flatMap(([row, h]) => [1, 3, 5, 7].map((col) => [col, row, 2, h])));
});

test('from an even page the large and the small grid lead back to the page it was', () => {
  const page = Array.from({ length: 8 }, (_, i) => block(`b${i}`, 1 + (i % 2) * 8, 1 + Math.floor(i / 2) * 6, 8, 4));
  let now = page;
  let cols = 16;
  for (const to of [8, 32, 16, 32, 8, 16]) {
    now = regridded(now, cols, to);
    cols = to;
  }
  assert.deepEqual(now, page);
});

test('no block is lost or crushed when a tall page goes to the large grid and then to the small one', () => {
  for (const [n, h, apart, w] of [
    [22, 7, 7, 8],
    [30, 5, 5, 8],
    [22, 7, 7, 7]
  ] as const) {
    const page = Array.from({ length: n * 2 }, (_, i) => block(`b${i}`, 1 + (i % 2) * w, 1 + Math.floor(i / 2) * apart, w, h));
    const large = regridded(page, 16, 32);
    const small = regridded(large, 32, 8);
    assert.equal(small.length, n * 2);
    assert.ok(small.every((b) => b.w >= 3 && b.h >= Math.floor(h / 2)));
  }
});

test('a picture beside two texts keeps its shape when the row has to narrow', () => {
  const saved = [block('a', 1, 1, 5, 5), { ...block('pic', 6, 1, 5, 5), kind: 'image' as const }, block('c', 11, 1, 6, 5), block('d', 1, 8, 5, 5), block('e', 6, 8, 5, 5), block('f', 11, 8, 6, 5)];
  const small = regridded(saved, 16, 8);
  assert.deepEqual(small.map((b) => [b.id, b.col, b.w, b.h]), [['a', 1, 2, 3], ['pic', 3, 3, 3], ['c', 6, 3, 3], ['d', 1, 2, 3], ['e', 3, 3, 3], ['f', 6, 3, 3]]);
});

test('the last row of a page filled to its end stays the last row', () => {
  const saved = [block('a', 1, 68, 3, 23), block('b', 4, 68, 13, 21), block('c', 1, 91, 16, 32), block('d', 5, 159, 12, 2)];
  const small = regridded(saved, 16, 8);
  assert.deepEqual(small.map((b) => [b.id, b.col, b.row, b.w, b.h]), [['a', 1, 35, 2, 12], ['b', 3, 35, 6, 11], ['c', 1, 47, 8, 16], ['d', 3, 80, 6, 1]]);
});

test('of boxes that lose the same a picture is narrowed last', () => {
  const saved = [block('a', 1, 1, 1, 4), { ...block('p', 2, 1, 5, 4), kind: 'image' as const }, block('c', 7, 1, 5, 4), block('d', 12, 1, 5, 4)];
  assert.deepEqual(regridded(saved, 16, 8).map((b) => [b.id, b.col, b.w]), [['a', 1, 1], ['p', 2, 3], ['c', 5, 2], ['d', 7, 2]]);
});

test('a page whose rows fit as they are gets no row added', () => {
  const saved = [block('a', 1, 1, 8, 3), block('b', 9, 1, 8, 3), block('c', 1, 5, 3, 4), block('d', 4, 5, 5, 4), block('e', 9, 5, 8, 4), block('f', 1, 11, 8, 3)];
  assert.deepEqual(regridded(saved, 16, 8).map((b) => [b.id, b.row, b.h]), [['a', 1, 2], ['b', 1, 2], ['c', 3, 2], ['d', 3, 2], ['e', 3, 2], ['f', 6, 2]]);
});

test('rows with the same columns narrow the same ones, also when only one of them holds a picture', () => {
  const saved = [1, 5].flatMap((row) => [[1, 1], [2, 5], [7, 5], [12, 5]].map(([col, w], i) => ({ ...block(`${row}${i}`, col!, row, w!, 4), ...(row === 1 && i === 1 ? { kind: 'image' as const } : {}) })));
  const columns = regridded(saved, 16, 8).map((b) => [b.col, b.w].join());
  assert.deepEqual(columns.slice(0, 4), ['1,1', '2,3', '5,2', '7,2']);
  assert.deepEqual(columns.slice(4), columns.slice(0, 4));
});

const isPage = (list: AboutBlock[], cols: number) => list.every((b, i) => fits(list.slice(0, i), b, cols));
const rowOf = (widths: number[], kind: AboutBlock['kind'] = 'text') => widths.map((w, i) => ({ ...block(`b${i}`, 1 + widths.slice(0, i).reduce((a, b) => a + b, 0), 1, w, 4), kind }));
const splits = (cells: number, n: number): number[][] => (n === 1 ? (cells > 1 ? [[cells]] : []) : Array.from({ length: Math.max(0, cells - 2 * n + 1) }, (_, i) => splits(cells - i - 2, n - 1).map((rest) => [i + 2, ...rest])).flat());

test('no block of three or more columns becomes a sliver of one, in any full row of two to six', () => {
  const rows = [2, 3, 4, 5, 6].flatMap((n) => splits(16, n));
  assert.equal(rows.length, 580);
  const slivers = rows.filter((widths) => regridded(rowOf(widths), 16, 8).some((b, i) => widths[i]! > 2 && b.w < 2));
  assert.deepEqual(slivers.map(String), []);
});

test('a row of blocks that would all be too narrow becomes two straight rows that are full like the one before', () => {
  const small = regridded(rowOf([3, 3, 3, 7]), 16, 8);
  assert.deepEqual(small.map((b) => [b.col, b.row, b.w]), [[1, 1, 3], [4, 1, 3], [7, 1, 2], [1, 3, 8]]);
});

test('two straight rows are split where the words need the fewest rows', () => {
  const small = regridded(rowOf([3, 3, 3, 3, 4]).map((b) => said(b, 12)), 16, 8);
  assert.deepEqual(small.map((b) => [b.col, b.row, b.w, b.h]), [[1, 1, 4, 2], [5, 1, 4, 2], [1, 3, 3, 2], [4, 3, 3, 2], [7, 3, 2, 2]]);
});

test('a picture is not stretched to fill a new row, and a row that had a gap is not filled', () => {
  const row = rowOf([3, 3, 3, 7]);
  const pictured = regridded(row.map((b, i) => (i === 1 ? { ...b, kind: 'image' as const } : b)), 16, 8);
  assert.deepEqual(pictured.map((b) => [b.col, b.row, b.w]), [[1, 1, 3], [4, 1, 2], [6, 1, 3], [1, 3, 8]]);
  const gap = [[1, 3], [4, 3], [7, 3], [11, 6]].map(([col, w], i) => ({ ...block(`g${i}`, col!, 1, w!, 4), kind: 'heading' as const }));
  assert.ok(regridded(gap, 16, 8).every((b, i) => b.w <= gap[i]!.w));
});

test('every full row of four to six stays in reading order on straight rows', () => {
  for (const widths of [4, 5, 6].flatMap((n) => splits(16, n))) {
    const small = regridded(rowOf(widths), 16, 8);
    assert.ok(isPage(small, 8));
    small.slice(1).forEach((b, i) => {
      const before = small[i]!;
      assert.ok(b.row === before.row ? b.col === before.col + before.w : b.col === 1 && b.row === before.row + before.h, `${widths}: block ${i + 1}`);
    });
  }
});

test('a very long text gets no more rows than it was drawn with, and is measured fast', () => {
  const long = 'a\n'.repeat(5000);
  const small = regridded(rowOf([3, 3, 3, 3, 4]).map((b, i) => (i === 0 ? { ...b, md: long } : b)), 16, 8);
  assert.deepEqual(small.map((b) => b.h), [16, 2, 2, 2, 2]);
  const page = Array.from({ length: 56 }, (_, i) => ({ ...block(`l${i}`, 1 + (i % 14) * 2, 1 + Math.floor(i / 14) * 6, 2, 4), kind: 'heading' as const, title: long, md: long }));
  const before = performance.now();
  regridded(page, 32, 16);
  assert.ok(performance.now() - before < 1000);
});

test('a longer text never gets a smaller box beside pictures', () => {
  const areas = [100, 450, 600, 650, 1200, 2500].map((letters) => {
    const row = rowOf([3, 3, 3, 3, 4]).map((b, i) => (i === 0 ? { ...b, h: 3, md: 'ab '.repeat(letters / 3) } : { ...b, h: 3, kind: i < 4 ? ('image' as const) : b.kind }));
    const { w, h } = regridded(row, 16, 8)[0]!;
    return w * h;
  });
  assert.deepEqual(areas, [...areas].sort((a, b) => a - b));
});

const BREAD = 'On weekends I bake bread and sell it at the small market by the river. Come early, because the rye loaves are gone before ten most days. ';

test('in a row of four texts of one height, the one that gets longer never gets a box that is shorter and no wider', () => {
  const rows = splits(16, 4).filter((widths) => Math.min(...widths) > 2);
  assert.equal(rows.length, 35);
  for (const widths of rows)
    for (const seat of [0, 1, 2, 3]) {
      let last = { w: 0, h: 0 };
      for (let letters = 40; letters <= 1200; letters += 40) {
        const row = rowOf(widths).map((b, i) => ({ ...b, h: 6, pad: 12, md: BREAD.repeat(9).slice(0, i === seat ? letters : 70 + i * 20) }));
        const now = regridded([...row, block('under', 1, 8, 16, 3)], 16, 8)[seat]!;
        assert.ok(now.h >= last.h || now.w > last.w, `${widths}, seat ${seat}, ${letters} letters: ${last.w}x${last.h} became ${now.w}x${now.h}`);
        last = now;
      }
    }
});

const saying = (letters: number) => 'I draw small comics about my cat and the garden and most weeks I post a new one here '.repeat(3).slice(0, letters).trim();

type Put = [col: number, row: number, w: number, h: number, letters: number, over?: Partial<AboutBlock>];
const wordy = (kind: AboutBlock['kind'], puts: Put[]) =>
  puts.map(([col, row, w, h, letters, over], i) => {
    const words = saying(letters);
    const own = kind === 'heading' || kind === 'panel' ? { title: words } : kind === 'schedule' ? { days: [words, '', '', '', '', '', ''] } : { md: words };
    return { ...block(`w${i}`, col, row, w, h), kind, pad: 12, file: 0, ...own, ...over };
  });
const boxes = (list: AboutBlock[]) => list.map((b) => [b.col, b.row, b.w, b.h].join('.')).join(' ');

const WRAPS = { sub: 'a longer line that wraps in a narrow box' };
const SHORT = { sub: 'a line' };
const LAST: Put = [1, 3, 16, 2, 24];

for (const [what, kind, puts, small] of [
  ['the words of a heading', 'heading', [[1, 1, 7, 1, 56, WRAPS], [8, 1, 6, 1, 144, WRAPS], [14, 1, 3, 1, 56, WRAPS], LAST], '1.1.8.1 1.2.5.1 6.2.3.1 1.3.8.1'],
  ['the words of a quote', 'quote', [[1, 1, 11, 2, 120], [12, 1, 5, 2, 144], LAST], '1.1.6.2 7.1.2.2 1.3.8.1'],
  ['the words of a day', 'schedule', [[1, 1, 11, 2, 56], [12, 1, 5, 2, 144], LAST], '1.1.5.2 6.1.3.2 1.3.8.1'],
  ['the title of a panel', 'panel', [[1, 1, 3, 2, 80], [4, 1, 13, 2, 144], LAST], '1.1.2.2 3.1.6.2 1.3.8.1'],
  ['the inner margin', 'text', [[1, 1, 11, 2, 80, { pad: 32 }], [12, 1, 5, 2, 24, { pad: 32 }], LAST], '1.1.6.2 7.1.2.2 1.3.8.1'],
  ['the wider letters of the typewriter font', 'text', [[1, 1, 5, 2, 40, { font: 'mono' }], [6, 1, 11, 2, 80, { font: 'mono' }], LAST], '1.1.3.2 4.1.5.2 1.3.8.1'],
  ['two lines of a long heading, not more', 'heading', [[1, 1, 11, 4, 80, SHORT], [12, 1, 5, 4, 80, SHORT], [1, 5, 16, 2, 24]], '1.1.5.2 6.1.3.2 1.3.8.1'],
  ['a heading in the typewriter font', 'heading', [[1, 1, 5, 1, 8, { font: 'mono', ...SHORT }], [6, 1, 5, 1, 80, { font: 'mono', ...SHORT }], [11, 1, 6, 1, 56, { font: 'mono', ...SHORT }], LAST], '1.1.8.1 1.2.5.1 6.2.3.1 1.3.8.1'],
  ['the indent of a quote', 'quote', [[1, 1, 11, 3, 24], [12, 1, 5, 3, 56], [1, 4, 16, 2, 24]], '1.1.6.3 7.1.2.3 1.4.8.1'],
  ['the wider letters of bold words', 'text', [[1, 1, 5, 2, 0, { md: `**${saying(120)}**` }], [6, 1, 11, 2, 0, { md: `**${saying(96)}**` }], [1, 3, 16, 2, 24]], '1.1.3.2 4.1.5.2 1.3.8.1']
] as [string, AboutBlock['kind'], Put[], string][])
  test(`a press counts ${what}`, () => assert.equal(boxes(regridded(wordy(kind, puts), 16, 8)), small));

test('the boxes of one new row are as tall as the tallest of them', () => {
  const saved = wordy('text', [[1, 1, 9, 1, 16], [10, 1, 3, 1, 80], [13, 1, 1, 1, 24], [14, 1, 3, 1, 152]]);
  assert.equal(boxes(regridded(saved, 16, 8)), '1.1.5.3 6.1.3.3 1.4.2.1 3.4.6.1');
});

test('of two blocks that would land on each other one moves a row down', () => {
  const saved = wordy('text', [[1, 1, 6, 3, 120], [7, 2, 1, 2, 80], [8, 2, 6, 2, 24], [14, 2, 3, 1, 144]]);
  const small = regridded(saved, 16, 8);
  assert.ok(isPage(small, 8));
  assert.equal(boxes(small), '1.1.3.2 4.2.1.1 5.2.3.1 7.3.2.1');
});

test('on a full page the largest block gives up a row, not a column and not a small block, for one with no room', () => {
  const saved = [[1, 1], [2, 32], [34, 32], [66, 29], [95, 31], [126, 32], [158, 3]].map(([row, h], i) => block(`f${i}`, 1, row!, 16, h!));
  assert.equal(boxes(rescaled(saved, 16, 8)), '1.1.8.1 1.2.8.15 1.18.8.16 1.34.8.15 1.49.8.16 1.65.8.16 1.17.1.1');
});

test('a press saves the same page from every window', () => {
  const pages = [
    rowOf([3, 3, 3, 7]).map((b) => ({ ...b, pad: 12, md: saying(86) })),
    wordy('text', [[1, 1, 11, 2, 40], [12, 1, 5, 2, 24], [1, 3, 16, 6, 160]]),
    wordy('heading', [[1, 1, 7, 2, 80], [8, 1, 5, 2, 112], [13, 1, 4, 2, 24]])
  ];
  const none = pages.map((page) => boxes(regridded(page, 16, 8)));
  const had = ['innerWidth', 'window', 'document', 'matchMedia'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  try {
    for (const width of [390, 600, 800, 1280, 1920]) {
      const matchMedia = (query: string) => ({ matches: width >= Number(/\d+/.exec(query)?.[0] ?? 0) });
      const body = { clientWidth: width, offsetWidth: width, getBoundingClientRect: () => ({ width }) };
      const seen = { innerWidth: width, matchMedia, document: { documentElement: body, body, querySelector: () => body, getElementById: () => body } };
      for (const [name, value] of Object.entries({ ...seen, window: seen })) Object.defineProperty(globalThis, name, { value, configurable: true });
      assert.deepEqual(pages.map((page) => boxes(regridded(page.map((b) => ({ ...b })), 16, 8))), none, `at ${width}`);
    }
  } finally {
    for (const [name, before] of had)
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
  }
});

const HAIKU = '漢字かなはい、今日は猫と庭の絵を描きました。';

for (const [what, h, rows, mid] of [
  ['a list', 5, 5, { md: Array.from({ length: 7 }, (_, i) => `- thing number ${i}`).join('\n') }],
  ['a large text', 9, 7, { md: `{lg|${BREAD.repeat(2).slice(0, 160)}}` }],
  ['a very large text', 9, 7, { md: `{xl|${BREAD.slice(0, 120)}}` }],
  ['the largest text', 14, 10, { md: `{2xl|${BREAD.slice(0, 88)}}` }],
  ['a text with a wide margin', 8, 8, { md: BREAD.slice(0, 120), pad: 48 }],
  ['a list with a wide margin', 5, 6, { md: '- thing one\n- thing two\n- thing three', pad: 48 }],
  ['a text of wide letters', 8, 5, { md: 'W'.repeat(120) }],
  ['a chinese text', 8, 6, { md: HAIKU.repeat(5) }],
  ['a chinese quote', 9, 6, { md: HAIKU.repeat(4), kind: 'quote' as const }]
] as const)
  test(`${what} in a box made narrower gets the rows it needs, and what is under the row moves down`, () => {
    const row = rowOf([5, 5, 6]).map((b, i) => ({ ...b, h, pad: 12, md: 'A few words.', ...(i === 1 ? mid : {}) }));
    const small = regridded([...row, block('under', 1, h + 1, 16, 2)], 16, 8);
    assert.equal(small[1]!.w, 2);
    assert.ok(small[1]!.h >= rows, `${small[1]!.h} rows, not ${rows}`);
    assert.equal(small[3]!.row, small[1]!.h + 1);
  });

const NARROWEST_CELL = 67.05;
const rowsAtNarrowest = (px: number) => Math.ceil((px + 18) / NARROWEST_CELL);
const CYRILLIC = 'Я рисую небольшие комиксы о моей кошке и саде, почти каждую неделю выкладываю новый. Если хотите напечатать, напишите мне.';
const GREEK = 'Σχεδιάζω μικρά κόμικς για τη γάτα μου και τον κήπο, και κάθε εβδομάδα ανεβάζω ένα καινούργιο εδώ.';
const GEORGIAN = 'ჩვენ ვაცხობთ პურს სახლში და შაბათობით ვყიდით მას პატარა ბაზარში მდინარის პირას. მოდით ადრე, რადგან პური მალე იყიდება. ';
const things = (count: number) => Array.from({ length: count }, (_, i) => `- thing number ${i}`).join('\n');

for (const [what, over, two, three] of [
  ['a list', { md: things(7) }, 568.8, 199.1],
  ['a large text', { md: `{lg|${BREAD.repeat(2).slice(0, 160).trim()}}` }, 782, 391],
  ['the largest text', { md: `{2xl|${BREAD.slice(0, 88).trim()}}` }, 910, 625.6],
  ['a text with a margin of 32', { md: BREAD, pad: 32 }, 682.5, 284.4],
  ['a text with a margin of 48', { md: BREAD.slice(0, 120).trim(), pad: 48 }, 1194.4, 341.3],
  ['a text in capitals', { md: BREAD.repeat(2).slice(0, 150).toUpperCase() }, 540.3, 284.4],
  ['a typewriter text', { md: BREAD, font: 'mono' }, 540.3, 255.9],
  ['a chinese text', { md: HAIKU.repeat(5) }, 654.1, 369.7],
  ['a russian text', { md: CYRILLIC }, 426.6, 255.9],
  ['a greek text', { md: GREEK }, 312.8, 170.6],
  ['a georgian text', { md: GEORGIAN.repeat(2) }, 853.1, 455],
  ['a text with no margin', { md: BREAD.repeat(4), pad: 0 }, 1137.5, 739.4]
] as [string, Partial<AboutBlock>, number, number][])
  test(`${what} in a box made narrower gets at most one row more than browsers need at text 125 in the narrowest window`, () => {
    for (const widths of [[5, 5, 6], [4, 4, 4, 4], [3, 5, 3, 5]])
      for (let h = 1; h <= 16; h += 1) {
        const row = rowOf(widths).map((b, i) => ({ ...b, h, pad: 12, md: 'A few words.', ...(i === 1 ? over : {}) }));
        const now = regridded([...row, block('under', 1, h + 1, 16, 2)], 16, 8)[1]!;
        assert.ok(now.w === 2 || now.w === 3, `${widths}: ${now.w} wide`);
        const need = rowsAtNarrowest(now.w === 2 ? two : three);
        assert.ok(now.h <= Math.max(Math.ceil(h / 2), need + 1), `${widths}, ${h} high: ${now.h} rows, ${need} needed`);
      }
  });

const HILLS = 'we close for two weeks and visit my sister in the hills, where the snow stays until March. Write to me when you want a loaf set aside, or just stop by and say hello to the cat. I draw small comics about';
const COMICS = `I post a new one here. ${BREAD}In winter ${HILLS}`;

for (const [what, h, rows, over, from = 16, to = 8] of [
  ['a heading over a long text', 10, 8, { md: `### the hills, where\n${HILLS}` }],
  ['a long plain text', 12, 9, { md: `my cat and the garden, and most weeks ${COMICS.slice(0, 225)}` }],
  ['a list of long lines', 9, 7, { md: '- rye loaves are gone before\n- On weekends I bake\n- and sell it at the small market by the river.\n- In winter we close for two\n- rye loaves are gone before ten most days.' }],
  ['a very long plain text', 8, 6, { md: COMICS }],
  ['a text with a margin of 16', 5, 4, { md: BREAD, pad: 16 }],
  ['a georgian text', 7, 6, { md: 'მე ვხატავ პატარა კომიქსებს ჩემს კატაზე და ბაღზე, და თითქმის ყოველ კვირას აქ ახალს ვაქვეყნებ. შაბათ-კვირას ვაცხობ პურს.' }],
  ['a very long plain text from the large grid', 16, 6, { md: COMICS }, 32],
  ['a text of the largest size from the large grid to the normal one', 40, 32, { md: `${'{2xl|'.repeat(4)}hi there cat${'}'.repeat(4)}` }, 32, 16],
  ['a long plain text from the large grid to the normal one', 24, 13, { md: `my cat and the garden, and most weeks ${COMICS.slice(0, 225)}` }, 32, 16]
] as [string, number, number, Partial<AboutBlock>, number?, number?][])
  test(`${what} that showed every word in some window gets the rows it needs there, at text 100 and 125`, () => {
    const saved = [...rowOf([5, 5, 6]).map((b, i) => ({ ...b, col: ((b.col - 1) * from) / 16 + 1, w: (b.w * from) / 16, h, pad: 12, md: i === 1 ? '' : 'A few words.', ...(i === 1 ? over : {}) })), block('under', 1, h + 1, from, 2)];
    const now = regridded(saved, from, to)[1]!;
    assert.equal(now.w, (2 * to) / 8 + (to === 16 ? 1 : 0));
    assert.ok(now.h >= rows, `${now.h} rows, not ${rows}`);
  });

for (const [count, h, rows, pad, from] of [
  [15, 8, 8, 12, 16],
  [10, 5, 5, 12, 16],
  [9, 4, 5, 24, 16],
  [9, 6, 6, 0, 16],
  [9, 8, 6, 24, 32]
] as const)
  test(`a list of ${count} lines that was already cut in a box ${h} of ${from} high keeps the share of its lines that showed`, () => {
    const md = Array.from({ length: count }, (_, i) => `- thing number ${i + 1}`).join('\n');
    const saved = [...rowOf([5, 5, 6]).map((b, i) => ({ ...b, col: ((b.col - 1) * from) / 16 + 1, w: (b.w * from) / 16, h, pad, md: i === 1 ? md : 'A few words.' })), block('under', 1, h + 1, from, 2)];
    const now = regridded(saved, from, 8)[1]!;
    assert.deepEqual([now.w, now.h], [2, rows]);
  });

test('a heading over a long text gets the fewest rows that show it in every window it was whole in', () => {
  const saved = [...rowOf([5, 5, 6]).map((b, i) => ({ ...b, h: 10, pad: 12, md: i === 1 ? `### the hills, where\n${HILLS}` : 'A few words.' })), block('under', 1, 11, 16, 2)];
  assert.equal(regridded(saved, 16, 8)[1]!.h, 8);
});

test('a list that just fits a box of the large grid gets the rows it needs beside the wider gaps of the normal grid', () => {
  const md = Array.from({ length: 10 }, (_, i) => `- thing number ${i + 1}`).join('\n');
  const saved = [...rowOf([4, 4, 4, 4]).map((b) => ({ ...b, col: (b.col - 1) * 2 + 1, w: 8, h: 16, pad: 12, md })), block('under', 1, 17, 32, 4)];
  const now = regridded(saved, 32, 16);
  assert.deepEqual(now.map((b) => b.w), [4, 4, 4, 4, 16]);
  assert.ok(now[0]!.h >= 13, `${now[0]!.h} rows`);
});

test('a block that has another under it only after the press gets the rows its words need', () => {
  const words = `${BREAD}${BREAD.slice(0, 60)}`;
  const saved = [{ ...block('m', 5, 1, 4, 4), pad: 12, md: words }, { ...block('c', 9, 5, 3, 4), pad: 12, md: 'hi' }, { ...block('d', 12, 5, 5, 4), pad: 12, md: 'hi' }];
  const [m, c] = regridded(saved, 16, 8);
  assert.ok(c!.col < m!.col + m!.w && c!.row >= m!.row + 6, boxes([m!, c!]));
  const row = [...rowOf([3, 3, 3, 3, 4]).map((b, i) => ({ ...b, h: 1, pad: 12, md: i === 2 ? BREAD.slice(0, 120) : 'hi' })), block('under', 1, 2, 3, 6)];
  assert.ok(regridded(row, 16, 8)[2]!.h >= 3);
});

test('a free row that words stood in is not rounded away', () => {
  const words = 'I draw small comics about my cat and the garden, and most weeks I post a new one here. On weekends I bake bread.';
  const saved = [block('top', 1, 1, 16, 1), { ...block('a', 1, 2, 8, 2), pad: 12, md: words }, { ...block('b', 9, 2, 8, 2), pad: 12, md: words }, block('under', 1, 5, 16, 2)];
  assert.equal(boxes(regridded(saved, 16, 8)), '1.1.8.1 1.2.4.1 5.2.4.1 1.4.8.1');
});

for (const [what, h, over, rows] of [
  ['a text one word short of a new line is read as short before the press', 7, { md: saying(156) }, 6],
  ['a text that just fills its rows gets one more after the press', 12, { md: saying(228) }, 9],
  ['a serif text gets the wider margin', 4, { md: saying(78), font: 'serif' }, 4],
  ['a typewriter text gets the wider margin', 7, { md: saying(78), font: 'mono' }, 6]
] as [string, number, Partial<AboutBlock>, number][])
  test(what, () => {
    const row = rowOf([5, 5, 6]).map((b, i) => ({ ...b, h, pad: 12, md: 'A few words.', ...(i === 1 ? over : {}) }));
    assert.equal(regridded([...row, block('under', 1, h + 1, 16, 2)], 16, 8)[1]!.h, rows);
  });

test('a little more margin or other letters do not double the rows of a box', () => {
  const rows = (over: Partial<AboutBlock>) =>
    [[5, 5, 6], [3, 5, 3, 5]].map((widths) => {
      const row = rowOf(widths).map((b, i) => ({ ...b, h: 3, pad: 12, md: 'A few words.', ...(i === 1 ? over : {}) }));
      return regridded([...row, block('under', 1, 4, 16, 2)], 16, 8)[1]!.h;
    });
  const english = 'I draw a few small comics of my old cat and a garden, almost every week I post a new one. If you would like it, write to me.';
  assert.deepEqual(rows({ md: english, pad: 25 }), rows({ md: english, pad: 24 }));
  assert.deepEqual(rows({ md: english, pad: 0 }), rows({ md: english, pad: 1 }));
  assert.deepEqual(rows({ md: CYRILLIC }), rows({ md: english }));
  assert.deepEqual(rows({ md: english.replace('draw', 'drаw') }), rows({ md: english }));
});

const besideTwo = (md: string) => regridded([...rowOf([5, 5, 6]).map((b, i) => ({ ...b, h: 7, pad: 12, md: i === 1 ? md : 'A few words.' })), block('under', 1, 8, 16, 2)], 16, 8)[1]!;

const times = (count: number, text: string, between: string) => Array.from({ length: count }, () => text).join(between);

for (const [what, h, rows, md] of [
  ['the indent of a numbered list', 6, 6, Array.from({ length: 4 }, (_, i) => `${i + 1}. draw the cat and the garden`).join('\n')],
  ['the indent of a quoted line', 6, 6, times(4, '> draw the cat and the garden', '\n')],
  ['the wide letters of korean', 6, 5, '주말에는 빵을 구워 강가의 작은 시장에서 팝니다. 호밀빵은 보통 열 시 전에 다 팔리니 일찍 오세요. 고양이와 정원 그림도 그립니다.'],
  ['the widths of cyrillic letters', 12, 10, 'Я рисую маленькие комиксы о моей кошке и саде, и почти каждую неделю выкладываю здесь новый. По выходным я пеку хлеб и продаю его на рынке.'.toUpperCase()],
  ['the widths of greek letters', 10, 8, 'Ζωγραφίζω μικρά κόμικς για τη γάτα μου και τον κήπο, και σχεδόν κάθε εβδομάδα ανεβάζω ένα καινούργιο εδώ. Τα σαββατοκύριακα ψήνω ψωμί.'],
  ['an empty line as the small gap it is drawn with', 6, 3, times(5, 'one line', '\n\n')],
  ['the gap between two parts', 10, 6, times(10, 'one line', '\n\n')],
  ['a heading in a text at the size it is drawn', 8, 8, times(6, '## watercolours and commissions', '\n')],
  ['the bold letters of a heading in a text', 8, 8, times(4, '## new drawings every friday', '\n')],
  ['a size mark in a size mark only up to the largest size', 10, 9, `${'{2xl|'.repeat(4)}hi${'}'.repeat(4)}`],
  ['a word in nested sizes between small ones', 20, 15, `some words ${'{2xl|'.repeat(4)}big${'}'.repeat(4)} and more words here for the cat`],
  ['size marks more than 32 deep as the letters the page shows', 12, 12, `${'{xl|'.repeat(35)}hi${'}'.repeat(35)}`],
  ['chinese that wraps at any letter', 3, 3, `hi ${'漢字かなはい今日は猫と庭の絵を描きました'.repeat(3).slice(0, 30)}`],
  ['the words of a link and not its address', 6, 3, times(2, '[my shop](https://example.com/a/very/long/address/of/a/page)', ' and ')],
  ['a brace in the name of a link as the end of the size mark', 5, 4, '{xl|[see my shop} and the garden today and every friday](https://e.co) hello'],
  ['a text of more than sixty lines to its end', 16, 12, times(30, saying(85), ' ')]
] as const)
  test(`a box made narrower counts ${what}`, () => {
    const row = rowOf([5, 5, 6]).map((b, i) => ({ ...b, h, pad: 12, md: i === 1 ? md : 'A few words.' }));
    const now = regridded([...row, block('under', 1, h + 1, 16, 2)], 16, 8)[1]!;
    assert.deepEqual([now.w, now.h], [2, rows]);
  });

test('a brace typed in a large text does not end its size', () => {
  const large = (typed: string) => besideTwo(`{xl|I am so happy today :${typed} The cat found a new home and the garden is full of flowers again}`).h;
  assert.equal(large('\\}'), large(')'));
  assert.equal(large('\\{'), large(')'));
  assert.ok(large('\\}') > besideTwo('I am so happy today :) The cat found a new home and the garden is full of flowers again').h);
});

test('a link that would run past the end of a large size does not keep the size open', () => {
  const rest = 'The cat found a new home and the garden is full of flowers again, so come by and take a bag.';
  assert.equal(besideTwo(`{xl|[a](b}c) ${rest}`).h, besideTwo(`{xl|a}bcd ${rest}`).h);
});

for (const [what, h, rows, md] of [
  ['a large size', 8, 5, '[{xl|my cat and the garden and the little shop by the river}](https://e.co/shop)'],
  ['bold in a large size', 14, 13, `[{2xl|**${'my cat and the garden and the little shop by the river '.repeat(2).trim()}**}](https://e.co/shop)`],
  ['a large size in a list', 10, 10, ['bread', 'soup', 'cake'].map((sold) => `- [{xl|${sold} from the oven}](https://e.co/shop) on friday`).join('\n')],
  ['bold words', 8, 5, `[**${'my cat and the garden and the little shop by the river where I sell bread every friday until ten'.slice(0, 92).trim()}**](https://e.co/shop)`],
  ['no words, so the address', 4, 3, '[](https://example.com/a/very/long/address/of/a/page/with/bread)']
] as const)
  test(`a link with ${what} gets rows for what the page draws`, () => {
    assert.equal(regridded([...rowOf([5, 5, 6]).map((b, i) => ({ ...b, h, pad: 12, md: i === 1 ? md : 'hi' })), block('under', 1, h + 1, 16, 2)], 16, 8)[1]!.h, rows);
  });

test('a link takes the same rows as its words alone, whatever marks they have', () => {
  const words = times(3, 'my cat and the garden and the little shop by the river', ' ');
  for (const label of [`{xl|${words.slice(0, 90)}}`, `**${words}**`, `*${words}*`, `__${words}__`, `~~${words}~~`, `**{lg|${words}}** and more`, `${'{xl|'.repeat(20)}cat${'}'.repeat(20)}`]) {
    const alone = besideTwo(label).h;
    assert.ok(alone > besideTwo('hi').h, label);
    assert.equal(besideTwo(`[${label}](https://e.co/shop)`).h, alone, label);
  }
});

test('a size mark around only a space counts as the letters it is shown as', () => {
  assert.equal(besideTwo('{2xl| } '.repeat(30)).h, besideTwo('\\{2xl| \\} '.repeat(30)).h);
  assert.ok(besideTwo('{2xl| } '.repeat(30)).h > besideTwo('hi').h);
});

test('a large panel title in wide capitals gets the row it needs', () => {
  const saved = [...rowOf([5, 5, 6]).map((b, i) => ({ ...b, h: 5, pad: 12, md: 'hi', ...(i === 1 ? { kind: 'panel' as const, file: 0, fill: 'accent' as const, title: 'from the lemon field for friends', md: '' } : {}) })), block('under', 1, 6, 16, 2)];
  assert.equal(regridded(saved, 16, 8)[1]!.h, 4);
});

test('an ampersand counts as the one letter it is', () => {
  const saved = [...rowOf([5, 5, 6]).map((b, i) => ({ ...b, h: 6, pad: 12, md: i === 1 ? times(3, 'bread & jam &', ' ') : 'hi' })), block('under', 1, 7, 16, 2)];
  assert.equal(regridded(saved, 16, 8)[1]!.h, 3);
});

test('a press takes no longer than the length of a text asks for', () => {
  const pieces = ['#', '>', '- ', '1. ', '*', '_', '~', '{', '}', '{xl|', '{xl|a}', '|', '[', ']', '](', '[a](', '[a](b)', '[](b)', 'https:// ', '(', ')', '\\', ' ', '\t', '\u00a0', '\u2028', '\u2029', '\n', 'a', '漢'];
  for (const first of ['', '# '])
    for (const piece of pieces)
      for (const last of ['', 'a\u2028b']) {
        const start = process.cpuUsage().user;
        besideTwo(first + piece.repeat(3000).slice(0, 3000 - first.length - last.length) + last);
        const ms = (process.cpuUsage().user - start) / 1000;
        assert.ok(ms < 500, `${JSON.stringify([first, piece, last])} took ${Math.round(ms)} ms`);
      }
});

const besidePictures = (seat: number, kind: AboutBlock['kind'], letters: number, pad?: number) => {
  const row = rowOf([3, 3, 3, 3, 4], 'image').map((b, i) => ({ ...b, h: 3, ...(i === seat ? { kind, pad, md: 'ab '.repeat(Math.floor(letters / 3)) } : {}) }));
  return regridded(row, 16, 8);
};
const areaOf = ({ w, h }: AboutBlock) => w * h;

for (const [name, seat, kind, shorter, longer, pad] of [
  ['text in the last seat', 4, 'text', 314, 315, 12],
  ['text in the last seat, with no padding set,', 4, 'text', 392, 393, undefined],
  ['text in the second seat', 1, 'text', 1541, 1542, 12],
  ['text in the first seat', 0, 'text', 3500, 3600, 12],
  ['quote in the last seat', 4, 'quote', 254, 255, 12],
  ['quote in the last seat, with no padding set,', 4, 'quote', 317, 318, undefined]
] as const)
  test(`beside pictures a ${name} keeps its box at ${longer} letters`, () => {
    const [before, after] = [shorter, longer].map((letters) => areaOf(besidePictures(seat, kind, letters, pad)[seat]!)) as [number, number];
    assert.ok(after >= before, `${before} became ${after}`);
  });

test('in any seat beside pictures a text or a quote never loses area as it grows, and its rows stay straight', () => {
  const counts = [...Array.from({ length: 220 }, (_, i) => 3 + i * 9), 2500, 2800, 3500, 3600, 4500, 6000, 12000];
  for (const kind of ['text', 'quote'] as const)
    for (const [seat, pad] of [0, 1, 2, 3, 4].flatMap((n) => [[n, undefined], [n, 12]] as const)) {
      let most = 0;
      for (const letters of counts) {
        const small = besidePictures(seat, kind, letters, pad);
        const area = areaOf(small[seat]!);
        assert.ok(area >= most, `${kind} in seat ${seat} at ${letters} letters: ${most} became ${area}`);
        most = area;
        small.slice(1).forEach((b, i) => assert.ok(b.row === small[i]!.row ? b.col === small[i]!.col + small[i]!.w : b.col === 1 && b.row === small[i]!.row + small[i]!.h));
      }
    }
});

test('of two long texts in one row the much longer one gets the wider box', () => {
  const row = rowOf([2, 2, 4, 3, 3, 2], 'image').map((b, i) => (i < 3 ? { ...said(b, [15, 136, 18][i]!), kind: 'text' as const } : b));
  const small = regridded(row, 16, 8);
  assert.ok(small[1]!.w > small[0]!.w && small[1]!.w > small[2]!.w, small.map((b) => b.w).join());
});

const widthsByRow = (list: AboutBlock[]) => [...new Set(list.map((b) => b.row))].map((row) => list.filter((b) => b.row === row).reduce((sum, b) => sum + b.w, 0));

test('a line of only pictures is left with no gap when a split of the row fills it', () => {
  for (const [widths, h, words] of [
    [[6, 3, 3, 2, 2], 3, [9, 161, 0, 0, 0]],
    [[3, 3, 3, 3, 2, 2], 2, [24, 6, 60, 0, 0, 0]],
    [[2, 3, 3, 5, 3], 4, [20, 0, 175, 0, 0]],
    [[6, 2, 3, 2, 3], 2, [12, 184, 0, 0, 0]],
    [[3, 2, 4, 4, 3], 4, [0, 0, 168, 0, 0]],
    [[3, 6, 3, 4], 3, [3, 145, 0, 0]]
  ] as const) {
    const row = rowOf([...widths], 'image').map((b, i) => ({ ...b, h, ...(words[i]! > 0 || (i === 1 && widths[0] === 3 && widths[1] === 2) ? { ...said(b, words[i]!), h, kind: 'text' as const } : {}) }));
    assert.deepEqual([...new Set(widthsByRow(regridded(row, 16, 8)))], [8], String(widths));
  }
});

test('a row where no block grows is split evenly, also when its blocks differ in height', () => {
  const row = rowOf([3, 3, 3, 3, 4], 'image').map((b, i) => ({ ...b, h: [2, 2, 6, 2, 2][i]!, ...(i === 0 ? { kind: 'text' as const, md: 'garden' } : {}) }));
  assert.deepEqual(regridded(row, 16, 8).map((b) => [b.col, b.row, b.w]), [[1, 1, 6], [7, 1, 2], [1, 2, 2], [3, 2, 2], [5, 2, 2]]);
});

test('no empty row appears under a block that lost no width', () => {
  const saved = [{ ...block('line', 1, 1, 32, 9), kind: 'divider' as const }, block('a', 1, 10, 19, 4), block('b', 20, 10, 13, 4)];
  assert.deepEqual(regridded(saved, 32, 8).map((b) => b.row), [1, 3, 3]);
});

test('blocks that land on the same column are placed by where they were, not by how they are stored', () => {
  const saved = [{ ...block('a', 1, 2, 7, 4), kind: 'schedule' as const }, { ...block('b', 8, 3, 2, 4), kind: 'gallery' as const }, { ...block('c', 10, 3, 7, 4), kind: 'schedule' as const }];
  const at = (list: AboutBlock[]) => Object.fromEntries(regridded(list, 16, 8).map((b) => [b.id, [b.col, b.row, b.w, b.h]]));
  assert.deepEqual(at([saved[0]!, saved[2]!, saved[1]!]), at(saved));
});

test('the order in which the blocks are stored changes nothing', () => {
  for (const widths of [[5, 4, 7], [3, 5, 3, 5], [3, 3, 3, 7], [3, 3, 3, 3, 4], [2, 9, 5]]) {
    const saved = [...rowOf(widths).map((b) => said(b, 9)), said(block('under', 1, 7, 9, 3), 20), block('next', 10, 7, 7, 3)];
    const at = (list: AboutBlock[]) => Object.fromEntries(regridded(list, 16, 8).map((b) => [b.id, [b.col, b.row, b.w, b.h]]));
    const mixed = saved.map((_, i) => saved[(i * 3 + 2) % saved.length]!);
    for (const other of [[...saved].reverse(), ...(new Set(mixed).size === saved.length ? [mixed] : [])]) assert.deepEqual(at(other), at(saved), `${widths}`);
  }
});

test('a heading or a days block is not made narrower than its share, so its title or its days stay whole', () => {
  for (const kind of ['heading', 'schedule'] as const) {
    assert.deepEqual(regridded(rowOf([5, 5, 6], kind), 16, 8).map((b) => [b.row, b.w]), [[1, 4], [1, 4], [3, 8]]);
    assert.deepEqual(regridded(rowOf([13, 3], kind), 16, 8).map((b) => [b.row, b.w]), [[1, 6], [1, 2]]);
    const mixed = rowOf([5, 6, 5]).map((b, i) => (i === 2 ? { ...b, kind } : b));
    assert.deepEqual(regridded(mixed, 16, 8).map((b) => [b.row, b.w]), [[1, 2], [1, 3], [1, 3]]);
  }
});

const pageOf = (blocks: [number, number, number, number, AboutBlock['kind']?][]) => blocks.map(([col, row, w, h, kind = 'text'], i) => ({ ...block(`b${i}`, col, row, w, h), kind }));

const PANEL_TITLES = ['commissions', 'illustrations', 'photography', 'market dates', 'announcements'];

const LARGE_TITLED: [string, Partial<AboutBlock>][] = [
  ['with a picture', { file: 7 }],
  ['on an uploaded picture', { fill: 'image', bg: 7 }],
  ['in the accent colour', { fill: 'accent' }]
];
const panels = (widths: number[], titles: string[], over: Partial<AboutBlock>) => rowOf(widths, 'panel').map((b, i) => ({ ...b, file: 0, title: titles[i % titles.length]!, ...over }));
const smallPanels = (widths: number[], titles: string[], over: Partial<AboutBlock> = { file: 7 }) => regridded(panels(widths, titles, over), 16, 8).map((b) => [b.row, b.w]);

for (const [what, over] of LARGE_TITLED)
  test(`a panel ${what} is never made narrower than the longest word of its title needs`, () => {
    assert.deepEqual(smallPanels([3, 5, 3, 5], PANEL_TITLES, over), [[1, 3], [1, 5], [3, 3], [3, 5]]);
    assert.deepEqual(smallPanels([11, 5], PANEL_TITLES, over), [[1, 5], [1, 3]]);
    assert.deepEqual(smallPanels([3, 5, 3, 5], ['my cat'], over).map(([row]) => row), [1, 1, 1, 1]);
    for (const widths of [2, 3, 4, 5].flatMap((n) => splits(16, n)))
      for (const [i, [, w]] of smallPanels(widths, ['announcements'], over).entries()) assert.ok(widths[i]! < 4 || w! >= Math.min(4, widths[i]! / 2), `${widths} gives ${w} for ${widths[i]}`);
  });

test('a plain panel draws a small title and keeps no width for it', () => {
  assert.deepEqual(smallPanels([3, 5, 3, 5], PANEL_TITLES, { file: 0, fill: 'card' }), smallPanels([3, 5, 3, 5], ['']));
});

test('a block set to picture without a picture is measured as its plain twin', () => {
  const twins = (over: Partial<AboutBlock>) => [over, { ...over, fill: 'image' as const, bg: 0 }];
  const [plain, bare] = twins({ fill: 'card' }).map((over) => smallPanels([3, 5, 3, 5], PANEL_TITLES, over));
  assert.deepEqual(bare, plain);
  assert.notDeepEqual(smallPanels([3, 5, 3, 5], PANEL_TITLES, { fill: 'image', bg: 7 }), plain);
  for (const kind of BLOCK_KINDS) {
    const [card, unset] = twins({ fill: 'card' }).map((over) => ({ kind, bg: 0, ...over }) as AboutBlock);
    assert.equal(clips(unset!), clips(card!), kind);
    assert.equal(growsHereOnly(unset!), false, kind);
  }
  assert.equal(growsHereOnly({ kind: 'heading', fill: 'image', bg: 7 }), true);
});

test('a row of panels is not split for a title that can wrap or that fits', () => {
  const rows = [2, 3, 4, 5].flatMap((n) => splits(16, n));
  const split = (titles: string[], over?: Partial<AboutBlock>) => rows.filter((widths) => new Set(smallPanels(widths, titles, over).map(([row]) => row)).size > 1).length;
  const none = split(['']);
  assert.equal(split(['我的漫画和我的猫咪花园', '今日は猫と庭の絵を描きました', '공지사항안내페이지', '最新消息']), none);
  assert.equal(split(['shop', 'cats', 'news', 'art']), none);
  for (const mark of ['-', '\u2010', '–', '—', '…', '?']) assert.equal(split([`illustrations${mark}commissions`]), split([`illustrations${mark} commissions`]), mark);
  assert.equal(split(['2024-2025']), none);
  assert.ok(split(['announcements']) > none);
  assert.ok(split(['market\u00a0dates']) > split(['market dates']));
  assert.ok(split(['WWWWWWW']) > split(['IIIIIII']));
  assert.equal(split(['IIIIIII']), none);
  assert.ok(split(['IIIIIIIIII'], { file: 7, font: 'mono' }) > split(['IIIIIIIIII']));
  assert.ok(split(['HHHHHHH'], { file: 7, font: 'serif' }) > split(['HHHHHHH']));
});

test('from the large grid a panel keeps the width of its title too', () => {
  const row = panels([5, 13, 9, 5], ['woodworking'], { file: 7 });
  for (const b of regridded(row, 32, 8)) assert.ok(b.w >= 2, `${b.w}`);
  for (const b of regridded(row, 32, 16)) assert.ok(b.w >= 3, `${b.w}`);
});

test('a title that is cut in every window before the press takes no width from its row', () => {
  assert.deepEqual(smallPanels([3, 5, 3, 5], ['internationalizationandlocalization']), smallPanels([3, 5, 3, 5], ['']));
});

test('on a page used to its last row a block stays in its row when no panel has a picture', () => {
  const saved = pageOf([[1, 155, 8, 6, 'heading'], [9, 155, 5, 6, 'heading'], [14, 155, 3, 6, 'panel']]);
  assert.deepEqual(regridded(saved, 16, 8).map((b) => [b.col, b.row, b.w, b.h]), [[1, 78, 4, 3], [5, 78, 2, 3], [7, 78, 2, 3]]);
});

test('a cyrillic or greek title keeps the width it needs and no more', () => {
  for (const [title, wide] of [['КАРТИНЫ', 3], ['НОВОСТИ', 2], ['ΕΙΚΟΝΕΣ', 3], ['ΣΧΕΔΙΑ', 2]] as const)
    assert.deepEqual(smallPanels([11, 5], ['', title]).map(([, w]) => w), [8 - wide, wide], title);
});

test('near the end of a page a title still keeps its width when that fits without a new row', () => {
  const saved = [...panels([11, 5], ['shop', 'announcements'], { file: 7 }).map((b) => ({ ...b, row: 139, h: 4 })), block('last', 12, 156, 5, 5)];
  assert.deepEqual(regridded(saved, 16, 8).slice(0, 2).map((b) => [b.row, b.w]), [[70, 5], [70, 3]]);
});

test('on a page with no room to split a row of titles the texts still get their rows', () => {
  const texts = rowOf([5, 5, 6]).map((b) => ({ ...b, id: `t${b.id}`, row: 151, h: 4, pad: 12, md: saying(120) }));
  const saved = [block('top', 1, 131, 16, 20), ...texts, ...panels([5, 5, 6], ['announcements'], { file: 7 }).map((b) => ({ ...b, row: 155, h: 4 }))];
  assert.deepEqual(regridded(saved, 16, 8).slice(1).map((b) => [b.row, b.h]), [[76, 3], [76, 3], [76, 3], [79, 2], [79, 2], [79, 2]]);
});

test('on a page with room for some of the rows the texts need they get those', () => {
  const texts = rowOf([5, 5, 6]).map((b) => ({ ...b, row: 120, h: 6, pad: 12, md: saying(120) }));
  const saved = [block('top', 1, 1, 16, 119), ...texts, block('end', 1, 126, 16, 35)];
  assert.deepEqual(regridded(saved, 16, 8).slice(1).map((b) => [b.row, b.h]), [[61, 4], [61, 4], [61, 4], [65, 16]]);
});

const SHOP = 'my cat and the garden and the little shop by the river where I sell bread every friday until ten, and';
const longPage = (large: string, plain: string, high = 10) => {
  let row = 1;
  return Array.from({ length: 12 }, (_, i) => {
    const h = i === 5 ? 4 : high;
    row += h;
    return rowOf([5, 5, 6]).map((b, j) => ({ ...b, id: `l${i}x${j}`, row: row - h, h, pad: 12, md: i !== 5 ? large : j === 1 ? plain : 'A few words.' }));
  }).flat();
};

test('on a page too long for every window the narrowest windows go without rows first, so each text keeps the rows a wider one needs', () => {
  const small = regridded(longPage(`{2xl|${SHOP}}`, BREAD.slice(0, 112).trim()), 16, 8);
  assert.deepEqual([...new Set(small.filter((b) => b.w === 2 && b.row < 70 && b.id !== 'l5x1').map((b) => b.h))], [7]);
  assert.ok(small.every((b) => b.row + b.h - 1 <= 80));
});

test('rows that are left on a long page are handed out evenly', () => {
  const small = regridded(longPage(`{2xl|${BREAD.slice(0, 92).trim()}}`, BREAD.slice(0, 112).trim(), 11), 16, 8);
  assert.deepEqual([...new Set(small.filter((b) => b.w === 2 && b.row < 70 && b.id !== 'l5x1').map((b) => b.h))], [7]);
});

test('a text far too long for its place at the end of the page takes no rows from the texts above', () => {
  const page = (end: number) => {
    const top = rowOf([5, 5, 6]).map((b) => ({ ...b, h: 10, pad: 12, md: saying(250) }));
    const last = { ...block('end', 1, 157, 16, 4), pad: 12, md: BREAD.repeat(20).slice(0, end) };
    return regridded([...top, { ...block('line', 1, 11, 16, 2), pad: 12, md: 'A few words.' }, last], 16, 8);
  };
  assert.deepEqual(page(2000).map((b) => b.h), page(60).map((b) => b.h));
});

type Row = { h: number; letters: number; mark?: string; widths?: number[] };
const pageEnd = (rows: Row[], { free, between = 0, end }: { free: number; between?: number; end?: { h: number; letters: number } }) => {
  const words = (letters: number) => BREAD.repeat(12).slice(0, letters).trim();
  const top = 160 - free - between - (end?.h ?? 0) - rows.reduce((sum, { h }) => sum + h, 0);
  let row = top + 1;
  const texts = rows.flatMap(({ h, letters, mark, widths = [5, 5, 6] }, i) => {
    row += h;
    return rowOf(widths).map((b, j) => ({ ...b, id: `r${i}x${j}`, row: row - h, h, pad: 12, md: mark ? `{${mark}|${words(letters)}}` : words(letters) }));
  });
  const last = end ? [{ ...block('end', 1, row + between, 16, end.h), pad: 12, md: words(end.letters) }] : [];
  return regridded([block('top', 1, 1, 16, top), ...texts, ...last], 16, 8);
};
const rowsAt = (list: AboutBlock[]) => [...new Map(list.slice(1).map((b) => [b.row, b.h]))];

test('the texts above leave the last row of a page the rows its own words need', () => {
  const rows = [{ h: 12, letters: 144 }, { h: 8, letters: 127, mark: 'lg' }, { h: 8, letters: 142, mark: 'xl' }];
  assert.deepEqual(rowsAt(pageEnd(rows, { free: 8 })), [[63, 6], [69, 4], [73, 4]]);
});

test('a last block stays at the end of a full page, so windows are left out in small steps', () => {
  const small = pageEnd([{ h: 6, letters: 192, mark: '2xl' }], { free: 0, between: 1, end: { h: 2, letters: 400 } });
  assert.deepEqual(rowsAt(small), [[77, 3], [80, 1]]);
});

test('no text gets more of the left rows than every window asks for', () => {
  const rows = [{ h: 8, letters: 48, mark: 'lg' }, { h: 10, letters: 99, mark: 'lg' }, { h: 7, letters: 116, mark: 'xl' }, { h: 8, letters: 84 }];
  assert.deepEqual(rowsAt(pageEnd(rows, { free: 0, between: 8, end: { h: 2, letters: 400 } })), [[60, 4], [64, 6], [70, 6], [76, 4], [80, 1]]);
});

test('on a page where the last text fits in no window the row above is still split, with no column of one', () => {
  const rows = [{ h: 8, letters: 158, mark: '2xl' }, { h: 5, letters: 239, mark: 'lg', widths: [2, 3, 3, 3, 5] }];
  const small = pageEnd(rows, { free: 8, end: { h: 2, letters: 1500 } });
  assert.deepEqual(small.slice(4, 9).map((b) => [b.row, b.w]), [[74, 2], [74, 3], [74, 3], [77, 3], [77, 5]]);
});

test('on a long page of the large grid each row still gets the row its words need beside the wider gaps of the normal grid', () => {
  const large = Array.from({ length: 20 }, (_, i) => rowOf([10, 10, 12]).map((b, j) => ({ ...b, id: `l${i}x${j}`, row: 1 + i * 14, h: 14, pad: 12, md: saying(160) }))).flat();
  assert.deepEqual(regridded(large, 32, 16).slice(0, -3).map((b) => b.h), large.slice(3).map(() => 8));
});

test('a list whole only at the smallest text size gets the rows it needs there', () => {
  const list = Array.from({ length: 14 }, (_, i) => `- ${BREAD.split(' ').slice((i * 3) % 18, ((i * 3) % 18) + 4 + (i % 3)).join(' ')}`).join('\n');
  const row = rowOf([3, 3, 3, 7]).map((b, i) => ({ ...b, h: 3, pad: 12, md: i === 0 ? list : 'A few words.' }));
  assert.equal(regridded([...row, block('under', 1, 6, 16, 2)], 16, 8)[0]!.h, 3);
});

const BAKED = ['bread on friday', 'soup in winter', 'lemon cake', 'rye loaves', 'plum jam', 'honey', 'oat cookies', 'butter buns', 'apple pie', 'cold milk', 'warm tea', 'pumpkin pie'];

for (const [name, between] of [['line', '\u2028'], ['paragraph', '\u2029']] as const) {
  const rowsJoined = (join: string, over: (words: string) => Partial<AboutBlock>) =>
    regridded([...rowOf([5, 5, 6]).map((b, i) => ({ ...b, h: 6, pad: 12, md: 'hi', ...(i === 1 ? over(BAKED.join(join)) : {}) })), block('under', 1, 7, 16, 2)], 16, 8)[1]!.h;

  test(`a unicode ${name} separator in a text starts a new line`, () => {
    assert.deepEqual([between, '  \n', ' '].map((join) => rowsJoined(join, (md) => ({ md }))), [4, 4, 5]);
  });

  test(`a unicode ${name} separator in a panel title starts a new line`, () => {
    assert.deepEqual([between, '\n', ' '].map((join) => rowsJoined(join, (title) => ({ kind: 'panel', file: 0, title, md: '' }))), [4, 4, 5]);
  });
}

for (const [what, widths, to, h, rows, over] of [
  ['text with curly quotes', [6, 10, 6, 10], 8, 5, 3, { pad: 0, md: 'cold.” “So am I.” “Let’s eat.” “Fine.” “It’s late.” “Isn’t it?” “Hi,” she' }],
  ['text with prices', [5, 5, 6], 8, 4, 4, { pad: 12, md: '· eggs £2 · milk £1 · buns £3 · figs £4 · plums £2 · nuts £5 bread' }],
  ['heading over a long line', [8, 8, 8, 8], 16, 34, 23, { kind: 'heading', pad: 12, title: 'sell it at the small', sub: 'og kom gerne forbi på mandag. Jeg tegner' }],
  ['large panel title', [6, 10, 6, 10], 16, 12, 9, { kind: 'panel', file: 0, fill: 'accent', pad: 24, title: 'bread and sell it at the small market by the river. I draw small', md: 'write to me' }]
] as const)
  test(`a ${what} that was whole gets the rows it needs`, () => {
    const from = widths.length === 4 ? 32 : 16;
    const saved = [...rowOf([...widths]).map((b, i) => ({ ...b, h, md: 'hi', pad: over.pad, ...(i === 1 ? over : {}) })), block('under', 1, h + 1, from, 2)];
    assert.equal(regridded(saved, from, to)[1]!.h, rows);
  });

test('a row that gives up gives every block its width back', () => {
  const saved = pageOf([[1, 1, 7, 2, 'heading'], [1, 3, 7, 3], [1, 6, 7, 2, 'image'], [8, 1, 2, 2, 'heading'], [8, 3, 2, 3, 'panel'], [8, 6, 2, 2, 'image'], [10, 1, 7, 7, 'heading']]);
  assert.deepEqual(regridded(saved, 16, 8).map((b) => b.w), [4, 4, 4, 1, 1, 1, 4]);
});

test('a page that reaches the last row but has room gets no sliver', () => {
  const saved = pageOf([[1, 129, 11, 13, 'image'], [1, 1, 10, 32, 'heading'], [12, 129, 3, 13, 'image'], [14, 1, 3, 32], [15, 129, 1, 13, 'image'], [1, 142, 5, 19, 'schedule'], [16, 36, 1, 29, 'schedule'], [10, 142, 7, 19, 'heading'], [6, 142, 4, 19, 'schedule'], [1, 65, 16, 1, 'heading'], [1, 33, 11, 30, 'heading'], [1, 63, 11, 2], [11, 1, 3, 32, 'image']]);
  const small = regridded(saved, 16, 8);
  assert.deepEqual(small.filter((b, i) => saved[i]!.w > 2 && b.w < 2), []);
  assert.deepEqual([small[5]!.w, small[7]!.w], [3, 4]);
});

const PACKED = '1,1,9,5 12,1,5,5 3,6,3,13 6,6,4,13 10,6,7,13 1,19,14,3 1,22,16,11 1,33,5,15 9,33,2,15 11,33,3,15 14,33,3,15 1,48,7,7 8,48,9,7 1,55,6,12 8,55,4,12 12,55,4,12 4,67,7,17 11,67,3,17 14,67,2,17 16,67,1,17 1,84,16,4 1,88,10,10 11,88,2,10 13,88,4,10 4,98,4,14 8,98,4,14 12,98,1,14 13,98,1,14 14,98,3,14 1,112,6,15 9,112,5,15 14,112,2,15 16,112,1,15 1,127,3,14 4,127,3,14 7,127,3,14 10,127,4,14 1,141,16,9 1,150,16,1 1,151,3,10 4,151,1,10 5,151,2,10 7,151,5,10 12,151,5,10';

test('a page used down to its last row keeps every block', () => {
  const saved = PACKED.split(' ').map((at, i) => {
    const [col, row, w, h] = at.split(',').map(Number) as [number, number, number, number];
    return block(`q${i}`, col, row, w, h);
  });
  assert.equal(saved.length, 44);
  const small = regridded(saved, 16, 8);
  assert.deepEqual(small.map((b) => b.id), saved.map((b) => b.id));
  assert.ok(isPage(small, 8));
});

test('no size change loses a block on random pages that use the last row', () => {
  let seed = 7;
  const upTo = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  for (let page = 0; page < 60; page += 1) {
    const from = [16, 32][page % 2]!;
    const saved: AboutBlock[] = [];
    for (let row = 1; row <= from * 10 && saved.length < 60; ) {
      const left = from * 10 - row + 1;
      const n = Math.min(1 + upTo(7), 60 - saved.length);
      const h = saved.length + n >= 53 ? Math.min(from * 2, left) : Math.min(from * 2, left, 1 + upTo(8));
      const edges = [1, ...Array.from({ length: n - 1 }, () => 2 + upTo(from - 1)), from + 1].sort((a, b) => a - b);
      edges.slice(1).forEach((edge, i) => {
        if (edge > edges[i]!) saved.push(block(`p${saved.length}`, edges[i]!, row, edge - edges[i]!, h));
      });
      row += h;
    }
    for (const to of [8, 16, 32].filter((cols) => cols !== from)) {
      const after = regridded(saved, from, to);
      assert.deepEqual(after.map((b) => b.id), saved.map((b) => b.id), `page ${page}, ${from} to ${to}`);
      assert.ok(isPage(after, to), `page ${page}, ${from} to ${to}`);
    }
  }
});

test('a narrow text with a wide margin gets the rows its 28 px of words take', () => {
  const rows = (pad: number) => regridded([{ ...block('m', 1, 1, 4, 6), pad, md: 'fine word' }, { ...block('beside', 5, 1, 28, 6), pad: 12, md: 'hi' }, block('under', 1, 7, 32, 2)], 32, 8)[0]!;
  assert.deepEqual([rows(12), rows(48)].map((b) => [b.w, b.h]), [[1, 2], [1, 2]]);
});
