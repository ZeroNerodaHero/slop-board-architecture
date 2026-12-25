import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import './alias.ts';

const { markdownToHtml } = await import('../src/infra/about-blocks.ts');
const { turnReader } = await import('../src/shared-components/about/directions.ts');
const { BLOCK_MOST, calm, costOf, NO_LIMITS, PAGE_MOST, roomOf, tooDear, tooMuch, weigh } = await import('../src/shared-components/about/drawing-cost.ts');
const { cheapPieces } = await import('../src/shared-components/about/cheap-drawing.ts');

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components/about', file), 'utf8');
const fill = (unit: string, n = 9_900) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const items = (n: number, item: (i: number) => string, sep = ',') => Array.from({ length: n }, (_, i) => item(i)).join(sep);
const PHONE = roomOf(366, 1, 12);
const DESK = roomOf(1_000, 1, 12);
const QUARTER = roomOf(1_000, 1 / 4, 12, { ...NO_LIMITS, calm: true });
const cost = (md: string, wide: number) => costOf(weigh(markdownToHtml(md)), wide);
const turnsOf = (text: string) =>
  text.split(' ').reduce((sum, word) => {
    const reader = turnReader();
    return [...word].reduce((turns, c) => turns + reader.read(c), sum);
  }, 0);
const own = (md: string) => ({ ...weigh(markdownToHtml(md)), reach: 0 });
const dear = (md: string) => tooDear(weigh(markdownToHtml(md)), DESK);

const TONGUES: Record<string, { names: string[]; words: string[]; coin: string; answers: string; title: string }> = {
  hebrew: {
    names: ['דנה', 'אורי', 'מאיה', 'איתי', 'שירה', 'עומר'],
    words: ['עץ', 'מכונית', 'חלב', 'דלת', 'ירח'],
    coin: '₪',
    answers: 'אבגד',
    title: 'רשימת הטלפונים של הכיתה'
  },
  arabic: {
    names: ['أحمد', 'فاطمة', 'يوسف', 'ليلى', 'عمر', 'نور'],
    words: ['شجرة', 'سيارة', 'حليب', 'باب', 'قمر'],
    coin: '﷼',
    answers: 'أبجد',
    title: 'قائمة الصف الأول'
  },
  persian: { names: ['آرش', 'مریم', 'رضا', 'سارا', 'نیما', 'لیلا'], words: ['درخت', 'ماشین', 'شیر', 'در', 'ماه'], coin: '﷼', answers: 'ابجد', title: 'فهرست کلاس ما' }
};
const ENGLISH = ['tree', 'car', 'milk', 'door', 'moon'];
const lists = ({ names, words, coin, answers }: (typeof TONGUES)[string], n: number): Record<string, string> => ({
  phones: items(n, (i) => `${names[i % 6]}+052-${3_456_789 + i * 4_321}`),
  prices: items(n, (i) => `${words[i % 5]}-${25 + i * 5}${coin}`),
  vocab: items(n, (i) => `${ENGLISH[i % 5]}=${words[i % 5]}`),
  quiz: items(n, (i) => `${i + 1}${answers[(i * 3) % 4]}`),
  names: items(n, (i) => names[i % 6]!),
  tags: items(n, (i) => `#${i % 2 ? ENGLISH[i % 5] : words[i % 5]}`, '')
});

test('a glued list of up to 200 items is drawn as it is, and so is the title above it', () => {
  for (const [tongue, words] of Object.entries(TONGUES))
    for (const n of [27, 36, 45, 62, 200])
      for (const [kind, list] of Object.entries(lists(words, n)))
        for (const room of [PHONE, DESK, QUARTER]) assert.equal(tooDear(own(`${words.title}\n${list}`), room), false, `${n} ${tongue} ${kind} at ${room.wide}`);
});

test('one page has room for two lists of 200 in narrow columns, not for a page of them', () => {
  const list = cost(lists(TONGUES.hebrew!, 200).vocab!, QUARTER.wide);
  assert.equal(calm([list, list]), true);
  assert.equal(calm(Array<number>(12).fill(list)), false);
  assert.equal(calm([cost(fill('aא'), QUARTER.wide)]), false);
});

test('no text is ever drawn in another order than its own', () => {
  for (const file of ['HtmlView.tsx', 'RichText.tsx', 'cheap-drawing.ts', 'drawing-cost.ts', 'BlockView.tsx'])
    assert.doesNotMatch(src(file), /bidi|data-typed|withoutMarks/, file);
  for (const text of [fill('aא'), fill('س1'), fill('\u202ea\u202c'), lists(TONGUES.hebrew!, 400).vocab!]) assert.equal(cheapPieces(text, DESK).join(''), text);
});

test('text that switches direction inside one unbroken run is over the budget, whatever makes it switch', () => {
  for (const unit of [
    'aא',
    'سa',
    'سa١',
    "س1'",
    'א1',
    'a\u0661',
    'ס\u200e',
    'a\u200f',
    '\u202ea\u202c',
    '\u2067a\u2069',
    'سก',
    'א\u0964',
    'א\u0cbf',
    'س\u00a0字\u00a0',
    'ס\u{18b00}',
    'א,a,',
    'א\u200da\u200d'
  ])
    assert.equal(dear(fill(unit)), true, JSON.stringify(unit));
  assert.equal(dear((fill('س', 32) + 'a').repeat(300)), true);
});

test('the budget for direction switches lies where a browser needs about a quarter of a second', () => {
  assert.ok(cost(fill('אa', 1_000), DESK.wide) < BLOCK_MOST / 3);
  assert.equal(dear(fill('אa', 1_500)), false);
  assert.equal(dear(fill('אa', 2_000)), true);
  const { vocab } = lists(TONGUES.hebrew!, 200);
  assert.ok(cost(vocab!, 340) > 100 && cost(vocab!, 340) < 250);
  assert.ok(cost(vocab!, 120) > 300);
});

test('switches between words cost little, however long the text', () => {
  for (const text of [
    fill('שלום hello עולם 2024, ב-5:30 '),
    fill('مرحبا hello بالعالم ٢٠٢٤، (١٢٣) '),
    fill('אa '),
    fill('השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 ')
  ]) {
    assert.equal(tooDear(own(text), DESK), false, text.slice(0, 40));
    assert.ok(costOf(own(text), 340) < 60, text.slice(0, 40));
    for (const piece of cheapPieces(text, DESK).slice(0, -1)) assert.match(piece, /[ -]$/);
  }
});

test('switches beside a sign cost more the further they are into the text', () => {
  for (const [unit, most] of [
    ['א, a, ', 113],
    ['ب, a, ', 113],
    ['א, a ', 140],
    ['a-א ', 197],
    ['ب1 ', 237],
    ['字־', 780],
    ['กא ', 662],
    ['कא ', 231]
  ] as const) {
    const long = cost(fill(unit), 340);
    assert.ok(long > most && long < most * 5, `${unit} ${long}`);
    assert.ok(long > 2.5 * cost(fill(unit, 4_950), 340), unit);
  }
  for (const unit of ['א, ב, ', 'א a, ', 'אa ', 'א字 ', 'א, 1, ']) assert.ok(cost(fill(unit), 340) < 60, unit);
  const lines = fill('א, a, ', 100).trim();
  assert.ok(cost(Array<string>(99).fill(lines).join('\n'), 340) < 40);
  assert.equal(cost('א,\na', 340) < 0.1, true);
});

test('a text that switches is drawn as it is up to a length, and over the budget a little past it', () => {
  for (const [unit, ...most] of [
    ['aא', 1_250, 1_750, 850],
    ['سa', 1_300, 1_000, 900],
    ['س1', 1_400, 950, 950],
    ['א1', 1_300, 1_850, 900],
    ["س1'", 1_650, 1_050, 1_150],
    ['\u202ea\u202c', 1_000, 1_350, 700],
    ['בا', 3_350, 1_350, 1_900],
    ['א, a, ', 6_950, 6_950, 5_300],
    ['ب, a, ', 6_950, 6_950, 5_300],
    ['ب1 ', 4_900, 4_900, 3_700],
    ['字־', 4_000, 4_000, 3_000],
    ['กא ', 2_850, 2_850, 2_150]
  ] as const)
    [PHONE, DESK, roomOf(1_000, 1 / 4, 12)].forEach((room, i) => {
      const at = (letters: number) => tooDear(weigh(markdownToHtml(fill(unit, Math.round(letters)))), room);
      assert.equal(at(most[i]! * 0.92), false, `${unit} at ${room.wide}`);
      assert.equal(at(most[i]! * 1.08), true, `${unit} at ${room.wide}`);
    });
});

test('glued lists with a space every 100 to 1,500 letters are drawn cheaply, and only a space ends a piece of a list of word pairs', () => {
  const groups = (unit: string, letters: number) => fill(`${fill(unit, letters)} `);
  const pairs = ['tree=עץ', 'car=מכונית', 'milk=חלב', 'door=דלת', 'moon=ירח'];
  const page = items(15, (k) => items(60, (i) => pairs[(i + k) % 5]!), ' ');
  assert.equal(page.length, 8_279);
  const texts = [page, ...[100, 300, 500, 1_000, 1_500].map((n) => groups('tree=עץ,', n)), groups('سa', 200), groups('#עץ#car', 500), groups('שלום,hello,', 1_000)];
  for (const text of texts)
    for (const room of [PHONE, DESK, roomOf(1_000, 1 / 4, 12)]) {
      assert.equal(tooDear(weigh(markdownToHtml(text)), room), true, `${text.slice(0, 20)} at ${room.wide}`);
      assert.ok(cheapPieces(text, room).every((piece) => piece.length <= 1_600), text.slice(0, 20));
    }
  const pieces = cheapPieces(page, DESK);
  assert.equal(pieces.join(''), page);
  assert.ok(pieces.length > 10 && pieces.slice(0, -1).every((piece) => piece.endsWith(' ')));
});

test('a page of half-full glued lists, or of digits with wide spaces, is cut at its spaces', () => {
  const list = (stretch: number, letters: number) => fill(`${fill('tree=עץ,car=מכונית,milk=חלב,', stretch)} `, letters);
  const pages: [string, number, RegExp][] = [
    [list(1_000, 4_004), 5, / $/],
    [fill(`${'א1'.repeat(100)}\u2003`), 6, /\u2003$/],
    [fill(`${'א1'.repeat(100)}\u3000`), 6, /\u3000$/]
  ];
  for (const [text, blocks, space] of pages)
    for (const room of [roomOf(1_000, 1, 12), roomOf(366, 1, 12)]) {
      const weight = weigh(markdownToHtml(text));
      assert.ok(costOf(weight, room.wide) * blocks > PAGE_MOST && tooDear(weight, room), `${space} at ${room.wide}`);
      const pieces = cheapPieces(text, room);
      assert.equal(pieces.join(''), text);
      assert.ok(pieces.length > 2 && pieces.slice(0, -1).every((piece) => space.test(piece)), `${space} at ${room.wide}`);
    }
  for (const prose of ['השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 ', 'מחיר\u200912\u2009₪, ', 'שלום עולם 2024 '])
    for (const wide of [1_000, 366]) assert.equal(tooDear(weigh(markdownToHtml(fill(prose))), roomOf(wide, 1, 12)), false, prose);
});

test('one glued list with spaces is cut at its spaces, also on a page that has nothing else', () => {
  const alone = { ...NO_LIMITS, calm: true };
  for (const letters of [300, 500, 1_000])
    for (const room of [roomOf(366, 1, 12, alone), roomOf(1_000, 1, 12, alone), QUARTER]) {
      const text = fill(`${fill('tree=עץ,', letters)} `);
      assert.equal(tooDear(weigh(markdownToHtml(text)), room), true);
      const pieces = cheapPieces(text, room);
      assert.equal(pieces.join(''), text);
      assert.ok(pieces.length > 5 && pieces.slice(0, -1).every((piece) => piece.endsWith(' ')), `${letters} at ${room.wide}`);
    }
  for (const prose of ['השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 ', 'שלום, hello, עולם, world, ', 'مرحبا، hello, بالعالم world. ٢٠٢٤ (١٢٣) ']) assert.equal(tooDear(weigh(markdownToHtml(fill(prose))), roomOf(1_000, 1, 12, alone)), false, prose);
  for (const { names } of Object.values(TONGUES)) assert.equal(tooDear(weigh(markdownToHtml(items(200, (i) => `${names[i % 6]}=${ENGLISH[i % 5]}`))), roomOf(366, 1, 12, alone)), false);
});

test('a page of words with commas between two directions is drawn in parts', () => {
  const page = (unit: string, wide: number) => tooMuch(Array<number>(60).fill(cost(fill(unit), wide)));
  for (const unit of ['א, a, ', 'שלום, hello, עולם, world, ', 'ب, a, ']) for (const { wide } of [PHONE, DESK, QUARTER]) assert.ok(page(unit, wide).length > 40, unit);
});

test('text that is drawn cheaply for its switches gets breaks between words', () => {
  const text = fill('กא, a ');
  const pieces = cheapPieces(text, PHONE);
  assert.equal(pieces.join(''), text);
  assert.ok(pieces.length > 50);
  assert.ok(pieces.slice(0, -1).every((piece) => piece.endsWith(' ')));
});

test('a separator inside a number is no switch, two signs between digits are', () => {
  assert.equal(turnsOf('ב 12.5,3:4/5-6'), 0);
  assert.equal(turnsOf('ב ١٢٫٥٠٠,٣'), 0);
  for (const unit of ["1'", '1(', '1..', '1\u00a0\u00a0', '-٢', '߁1', '\u{1e950}1', 'א\u{18b00}', 'א\u{1aff0}', '٣،2', '٣:2:', '٣.2.', '٣1', '۴٣', '۴.٣'])
    assert.ok(turnsOf(`א${fill(unit)}`) > 3_000, unit);
  assert.ok(turnsOf("ב 1'1") > 0);
});

test('a text box that is being edited is left alone', () => {
  assert.match(src('RichText.tsx'), /const cheap = !editable && [^;]+;[^]+if \(cheap\) drawCheaply\(el, weightOf\(html\), room, true\);/);
});
