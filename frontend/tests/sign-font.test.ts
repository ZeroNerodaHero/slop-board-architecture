import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';

import './alias.ts';

const { FACES, lateSigns, PARTS, signFace, signParts, SIGNS_MOST, signsIn } = await import('../src/shared-components/about/sign-font.ts');
const { markedPieces, signPieces } = await import('../src/shared-components/direction-marks.ts');
const { cardBound, previewBound, textBound, wordsBound } = await import('../src/shared-components/text-bound.ts');
const { costOf, drawnSigns, NO_LIMITS, plainWeight, roomOf, tooDear, waitOf, weightOf } = await import('../src/shared-components/about/drawing-cost.ts');
const { parsePost, renderInline } = await import('../src/app/board/post-format.ts');

const src = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');
const of = (...codes: number[]) => String.fromCodePoint(...codes);
const rows = (all: number[][]) => all.map((codes) => of(...codes));
const DOVE = 0x1f54a;
const HEART = 0x2764;
const NAMED = rows([[DOVE, 0x1f385], [DOVE, 0x1f385, HEART], [DOVE, 0x1f385, 0x2197], [0x1f1e6, 0x7d5], [0x1f336, 0x20], [0x200d, 0x1f1f0], [0x1f3fb], [0x1f34b, 0x1f3ff]]);
const LATE = rows([[0x1f3fb, 0x20], [0x1f171, 0x1f3fd], [0x1f3ff, DOVE], [DOVE, 0xb298, 0x3002], [DOVE, 0xa7c0], [DOVE, 0xfe0e], [DOVE, 0x301], [0x1f1f7, 0x1f1eb], [0x1f1eb, 0x1f1f7, 0x200d], [DOVE, 0x2a, 0x2a, HEART], [DOVE, HEART, 0x633], [0x2695, DOVE, 0x2695, 0x64b, 0x1f486], [DOVE, 0x5b0, 0x1f385], [0x1f3ff, 0x20, 0x1f3fe, 0x64b, 0x1f373], [0x26f8, 0x1f1f2, 0xfe0e], [0x20e3, 0x1f1ef, 0x200d, 0x1f3fd, 0x1f1ef], [0x1f3fd, 0x3b1, 0x1f3fb, 0x62], [0x1f400, 0x2600, 0x1f3fd], [0x1f400, 0x1f3fd, 0x20, 0x1f3fd], [DOVE, 0x20e3, 0x20e3, 0x1f385], [DOVE, 0x61, 0x20e3, HEART, 0x1f385], [DOVE, 0x1f385, HEART, DOVE, HEART, 0x200d, 0x200d, 0x20], [DOVE, 0xfe0e, 0x301, 0x20], [0x1f32b, 0x20, 0x62, 0x20, 0x5b0, 0x64b], [0x3099, 0x1f4fd, 0x323], [0x1f518, 0xe31, 0x20dd, 0x1f578], [DOVE, 0x1f385, HEART, DOVE, HEART, 0x20, 0x200d], [DOVE, 0x1f385, HEART, DOVE, HEART, 0x3b1, 0x200d], [DOVE, 0x1f385, HEART, DOVE, HEART, 0x323, 0x200d], [DOVE, 0x1f385, HEART, DOVE, HEART, 0x20, 0x5b0], [DOVE, 0xe31, DOVE, 0x93e], [0x1f58c, 0xe48, 0x442, 0x651, 0x1f48f], [DOVE, 0x1f5ef, 0x27a1, 0x308, 0x31], [0x1f471, 0x64b, DOVE, 0x308], [DOVE, 0x61, 0x20dd, 0x1f385], [DOVE, 0x43f, 0x3099, 0x1f385]]);
const PARTED = rows([[DOVE, 0x1f385, HEART, DOVE, HEART], [0x3b1, DOVE, 0x62, HEART, 0xa], [DOVE, 0xfe0e, 0x20], [DOVE, 0xfe0e, HEART], [DOVE, 0x301, 0x1f385], [0x1f3ff, DOVE, 0x1f385], [0x1f3ff, 0xa], [DOVE, 0x1f385, HEART, DOVE, HEART, 0x200d, 0x20], [DOVE, 0x20e3, 0x1f385], [DOVE, 0x20dd, 0x1f385]]);
const WIDE = rows([[DOVE, HEART], [DOVE, 0x1f170, 0x20], [DOVE, 0x20, 0x2600], [DOVE, 0x2197], [DOVE, HEART, 0x68, 0x74, 0x74, 0x70, 0x73, 0x3a, 0x2f, 0x2f, 0x61, 0x2e, 0x62, 0x20]]);
const BESIDE = rows([[0x2197], [0x2665], [0x25b6], [0x2611], [0x1f170], [0x1f17f]]);
const ODD = rows([[0x61, 0x5b0], [0x5d0, 0x301, 0x64b], [0x10a0], [0x3105], [0x1c90], [0x2187], [0x2b4d], [0x2bc6], [0x2ed5], [0x31e0], [0x33ff]]);
const ORDINARY = ['😂', '❤️', '❤', '👍🏻', '👋🏽', '🇫🇷', '🇯🇵🇧🇷', '👨‍👩‍👧', '👩🏽‍🚀', '🏳️‍🌈', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '❤️‍🔥', '1️⃣', '#️⃣', '☀️', '☀', '✌️', '✌🏽', '🕊️', '🌶️', '🕵️‍♂️', '🧑‍🤝‍🧑', '👁️‍🗨️', '™', '→', '★'];
const words = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(words).join('');
  return words((node as { props: { children: unknown } }).props.children);
};

let now = 0;
const visit = () => {
  now += 5_000;
};

beforeEach(() => {
  visit();
  mock.method(performance, 'now', () => now);
});
afterEach(() => mock.restoreAll());

test('ordinary emoji are drawn as ever, however many there are', () => {
  for (const sign of ORDINARY) {
    const text = `${sign} `.repeat(200);
    assert.equal(signsIn(text), 'as ever', sign);
    assert.equal(lateSigns(text), 0, sign);
    assert.equal(signPieces(text), text, sign);
  }
  for (const words of ['שלום ', 'مرحبا ', 'नमस्ते ', 'สวัสดี ', '你好 ']) assert.equal(signsIn(`${words}${ORDINARY.join('')}`.repeat(20)), 'as ever', words);
});

test('a row of plain signs changes nothing up to the limit', () => {
  for (const row of [...NAMED, ...WIDE, ...LATE, ...PARTED]) {
    visit();
    const some = row.repeat(SIGNS_MOST / 2);
    assert.equal(signsIn(some), 'as ever', row);
    assert.equal(textBound(some), textBound('ab'.repeat(20)), row);
  }
});

test('over the limit a text names its font as a whole, with the same letters', () => {
  for (const [name, row] of [...NAMED.map((row) => ['named', row] as const), ...WIDE.map((row) => ['wide', row] as const)]) {
    const text = row.repeat(400);
    assert.equal(signsIn(text), name, row);
    assert.equal(lateSigns(text), 0, row);
    const drawn = signPieces(text) as unknown as { type: string; props: { className: string; children: unknown } };
    assert.equal(drawn.type, 'span');
    assert.equal(drawn.props.className, FACES[name]);
    assert.equal(drawn.props.children, text);
    assert.equal(words(markedPieces(text)), text);
  }
});

test('a text that a name would change is drawn as ever and only waits until it is near', () => {
  for (const row of LATE) {
    const text = row.repeat(400);
    assert.equal(signsIn(text), 'late', row);
    assert.equal(signPieces(text), text, row);
    assert.equal(signFace(signsIn(text)), '');
    assert.ok(textBound(text)?.className.startsWith('[content-visibility:auto]'), row);
  }
});

test('a row whose signs change their font again and again is drawn as ever until the page has spent its time on such rows, then in parts', () => {
  for (const row of PARTED) {
    visit();
    const some = row.repeat(row.includes('\ufe0e') ? 15 : 40);
    const looks = signsIn(some);
    assert.notEqual(looks, 'parts', row);
    const text = row.repeat(400);
    assert.equal(signsIn(text), 'parts', row);
    assert.equal(lateSigns(text), 0, row);
    const drawn = signPieces(text, signsIn(text)) as unknown as { props: { className: string } };
    assert.equal(drawn.props.className, FACES.parts);
    assert.equal(words(drawn), text, row);
    assert.equal(words(markedPieces(text)), text, row);
    visit();
    assert.equal(signsIn(some), looks, row);
  }
});

const SANTA = 0x1f385;
const FAST = rows([
  [0x1f525, 0x1ab0, DOVE], [SANTA, 0x1ab0, DOVE, SANTA], [DOVE, 0xfe0f, 0x1ab0, DOVE], [0x1f525, 0x1dd0, DOVE], [0x1f525, 0x0897, DOVE], [0x1f525, 0x11a01, DOVE],
  [0x1f170, 0x20d7, DOVE, SANTA], [0x1f170, 0xfe20, DOVE, HEART, SANTA], [0x1f170, 0x1dc4, DOVE, SANTA], [0x1f202, 0x20d7, DOVE, SANTA],
  [0x1f44d, 0x1f3fb, 0xfe0e, 0x2708], [0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467, 0xfe0e, 0x2708], [0x1f575, 0xfe0f, 0x200d, 0x2642, 0xfe0f, 0xfe0e, 0x2708], [0x1f3f3, 0xfe0f, 0x200d, 0x1f308, 0xfe0e, 0x2708], [DOVE, 0xfe0f, 0xfe0e, 0x2708], [DOVE, 0xfe0e, 0x2708, 0xfe0e]
]);
const STILL = rows([[0x1f525, 0x1dc4, DOVE], [0x1f525, 0x1ab0, SANTA, DOVE], [0x1f525, 0x1ab0, 0xa, DOVE], [0x1f170, 0x301, DOVE, SANTA], [SANTA, DOVE, 0x1f170, 0x20d7, SANTA], [0x1f44d, 0x1f3fb, 0xfe0e, DOVE], [DOVE, 0xfe0e, 0x2708], [DOVE, 0xfe0e, 0x2708, 0xfe0e, 0x20]]);
const OWN = [[0x1ecd, 0x301], [0x1f00, 0x301], [0xa641, 0x301], [0x304b, 0x3099], [0x306f, 0x309a], [0x31f7, 0x309a], [0xf56, 0xf66, 0xf92, 0xfb2, 0xf74, 0xf56], [0x1000, 0x1082], [0x1230, 0x135f], [0x1820, 0x1885], [0x750, 0x64e], [0xfb2a, 0x5b8]].map((codes) => of(...codes, 0x20, DOVE, SANTA, HEART));

test('a row that draws fast keeps its look and takes nothing from the time of the page', () => {
  for (const row of FAST) {
    visit();
    for (let i = 0; i < 20; i += 1) assert.notEqual(signsIn(`${i} ${row.repeat(200)}`), 'parts', row);
    assert.notEqual(signsIn(PARTED[0]!.repeat(40)), 'parts', row);
  }
  for (const row of STILL) assert.equal(signsIn(row.repeat(400)), 'parts', row);
});

test('a circle or a keycap on a loose skin tone keeps its look, one on a sign or on a hand with a skin tone counts, other frames keep their look', () => {
  const looks = (row: string) => Array.from({ length: 60 }, (_, i) => signsIn(`${i}\n${row.repeat(120)}`));
  for (const frame of [0x20dd, 0x20e3]) {
    for (const row of rows([[0x1f3fc, frame, 0x1f17f, 0x1f17f], [0x1f3fc, frame, DOVE, 0x1f385], [0x1f171, 0x1f3fc, DOVE, frame, SANTA], [0x1f17e, 0xfe0f, 0x1f3fb, DOVE, frame, SANTA]])) assert.ok(!looks(row).includes('parts'), row);
    for (const row of rows([[DOVE, frame, 0x1f385], [0x1f44b, 0x1f3fc, frame, DOVE, 0x1f385]])) assert.equal(looks(row).at(-1), 'parts', row);
  }
  for (const row of [0x20de, 0x20df, 0x20e0, 0x20e2, 0x20e4].map((frame) => of(DOVE, frame, SANTA))) assert.ok(!looks(row).includes('parts'), row);
});

test('letters with marks of their own alphabet count like other letters, those with a mark of another keep their look', () => {
  for (const row of OWN) assert.equal(signsIn(row.repeat(400)), 'parts', row);
  for (const row of rows([[0x1ecd, 0x5b0], [0x304b, 0x301], [0xf56, 0x301], [0x1000, 0x3099], [0x750, 0x5b0]])) assert.equal(signsIn(`${row} ${of(DOVE, SANTA, HEART)}`.repeat(400)), 'late', row);
});

test('texts of one page share the time, each keeps its look, and a quick row is never in parts', () => {
  const text = (i: number) => `${i} ${PARTED[0]!.repeat(40)}`;
  const looks = Array.from({ length: 20 }, (_, i) => signsIn(text(i)));
  const whole = looks.indexOf('parts');
  assert.ok(whole > 1 && whole < 10, String(whole));
  assert.ok(looks.slice(whole).every((signs) => signs === 'parts'));
  for (const row of LATE) assert.equal(signsIn(row.repeat(900)), 'late', row);
  visit();
  assert.deepEqual(
    Array.from({ length: 20 }, (_, i) => signsIn(text(i))),
    looks
  );
  visit();
  assert.equal(signsIn(text(99)), 'late');
});

test('a short row counts too when each of its signs costs as much as a row', () => {
  const row = (i: number) => `${i} ${of(DOVE, 0xfe0e, 0x20).repeat(20)}`;
  const looks = Array.from({ length: 9 }, (_, i) => signsIn(row(i)));
  assert.deepEqual([looks[0], looks.at(-1)], ['as ever', 'parts']);
  visit();
  for (let i = 100; i < 200; i += 1) assert.equal(signsIn(`${i} ${of(HEART, 0x20).repeat(25)}${of(DOVE)}`), 'as ever');
});

test('every copy of a text counts, and asking about a text without drawing it does not', () => {
  const text = PARTED[0]!.repeat(60);
  for (let i = 0; i < 20; i += 1) assert.equal(lateSigns(text), 120);
  const looks = Array.from({ length: 20 }, () => signsIn(text));
  assert.equal(looks[0], 'late');
  assert.equal(looks.at(-1), 'parts');
  assert.equal(lateSigns(text), 0);
  visit();
  const html = `<p>${PARTED[1]!.repeat(60).replaceAll('\n', '<br>')}</p>`;
  assert.equal(weightOf(html).face, 'late');
  assert.equal(Array.from({ length: 20 }, () => drawnSigns(weightOf(html))).at(-1), 'parts');
});

test('only a mark, or a heart that is drawn in colour, stands on its own', () => {
  const [dove, heart, mark] = [of(DOVE), of(HEART), of(0xfe0e)];
  assert.deepEqual(signParts(`a ${dove}${mark} b`), [{ text: `a ${dove}` }, { text: mark, face: 'mark' }, { text: ' b' }]);
  assert.deepEqual(signParts(`${heart} a\n${dove}${heart}`), [{ text: `${heart} a\n${dove}` }, { text: heart, face: 'wide' }]);
  const drawn = signPieces(`${dove}${heart}`.repeat(2), 'parts') as unknown as { props: { children: { props?: { className: string } }[] } };
  assert.equal(drawn.props.children[1]?.props?.className, PARTS.wide);
});

test('a sign that only the font of the site has itself is named in that font alone when it stands on both sides', () => {
  const row = of(DOVE).repeat(40);
  for (const sign of BESIDE) {
    assert.equal(signsIn(`${sign} ${row}`), 'named', sign);
    assert.equal(signsIn(`${row} ${sign}`), 'wide', sign);
    assert.equal(signsIn(`${sign} ${row} ${sign}`), 'named in sans', sign);
    assert.equal(signsIn(`${sign} ${row} ${of(HEART)}`), 'wide in sans', sign);
    assert.equal(signsIn(`${sign}\ufe0f ${row}`), 'named', sign);
  }
  assert.equal(signFace('named in sans'), '[font-family:var(--signed-sans)]');
  assert.equal(signFace('wide in sans'), '[font-family:var(--wide-sans)]');
  for (const sign of ODD) assert.equal(signsIn(`${sign} ${row}`), 'late', sign);
});

test('a letter of another alphabet starts anew, unless it cannot be told where', () => {
  const [dove, heart] = [of(DOVE), of(HEART)];
  const row = `${dove}b${heart}`.repeat(40);
  assert.equal(signsIn(row), 'wide');
  assert.equal(signsIn(`a\n${row}`), 'wide');
  assert.equal(signsIn(`\u03b1\n${row}`), 'late');
  assert.equal(signsIn(`\u03b1(a)${row}`), 'late');
  assert.equal(signsIn(`${`${dove}\u03b1b${heart}`.repeat(40)}`), 'named');
});

test('an about block tells a new line from a part of a line', () => {
  const [dove, heart] = [of(DOVE).repeat(40), of(HEART)];
  assert.equal(plainWeight(`${dove}${heart}`).face, 'wide');
  assert.equal(weightOf(`<p>${dove}</p><p>${heart}</p>`).face, 'named');
  assert.equal(weightOf(`<p>${dove}<strong>${heart}</strong></p>`).face, 'late');
});

test('rows and previews keep their layout', () => {
  for (const row of [...NAMED, ...WIDE, ...LATE, ...PARTED].filter((row) => !/\p{Script=Nko}/u.test(row))) {
    const text = row.repeat(40);
    assert.equal(wordsBound(text), null, row);
    assert.equal(cardBound(text).text, text, row);
    assert.equal(previewBound(text).text, text, row);
  }
});

test('an about page lets such a block wait, and never draws it another way', () => {
  const room = roomOf(1_000, 1, 12, NO_LIMITS);
  for (const row of LATE.slice(0, 4)) {
    const weight = plainWeight(`${row} `.repeat(900));
    assert.ok(waitOf(weight, room.wide) > costOf(weight, room.wide) + 200, row);
    assert.equal(tooDear(weight, room), false, row);
  }
});

test('the site and the admin pages know the font by its name', () => {
  for (const file of ['src/app/globals.css', '../admin/web/src/index.css'])
    for (const name of ['Signs', 'Wide Signs']) assert.match(src(file), new RegExp(`@font-face \\{\\s*font-family: ${name};\\s*src: local\\('Apple Color Emoji'\\)`), `${file} ${name}`);
});

test('every font of a page has a list of its own with the signs in it', async () => {
  const { default: postcss } = await import('postcss');
  const { default: tailwindcss } = await import('tailwindcss');
  const { default: resolveConfig } = await import('tailwindcss/resolveConfig.js');
  const { signedFonts } = await import('../src/infra/signed-fonts.ts');
  for (const file of ['tailwind.config.ts', '../admin/web/tailwind.config.ts']) {
    assert.match(src(file), /plugins: \[\s*signedFonts\b/, file);
    const [, sans = '', code = ''] = /sans: \[(.+)\],\s*code: \[(.+)\]/.exec(src(file)) ?? [];
    const own = { sans: sans.split(', ').map((font) => font.slice(1, -1)), code: code.split(', ').map((font) => font.slice(1, -1)) };
    const config = { theme: { extend: { fontFamily: own } }, plugins: [signedFonts] };
    const fonts = resolveConfig({ ...config, content: [] }).theme.fontFamily as Record<string, string[]>;
    const names = Object.keys(fonts);
    assert.deepEqual(names.sort(), ['code', 'mono', 'sans', 'serif']);
    const { css } = await postcss([
      tailwindcss({ ...config, content: [{ raw: `${names.map((name) => `font-${name}`).join(' ')} font-[650] ${[...Object.values(FACES), ...Object.values(PARTS)].join(' ')}` }] })
    ]).process('@tailwind base; @tailwind utilities;', { from: undefined });
    const listed = (rule: string) => new RegExp(`${rule} ?\\{\\s*--unsigned: ([^;}]+);\\s*--signed: ([^;}]+);\\s*--signed-sans: ([^;}]+);\\s*--wide: ([^;}]+);\\s*--wide-sans: ([^;}]+)`).exec(css)?.slice(1);
    const both = (name: string) => {
      const plain = fonts[name] ?? [];
      return [plain.join(', '), ...['Signs', 'Wide Signs'].flatMap((font) => {
        const signed = plain.toSpliced(-1, 0, font).join(', ');
        return [signed, name === 'sans' ? signed : plain.join(', ')];
      })];
    };
    for (const name of names) assert.deepEqual(listed(`\\.font-${name}`), both(name), `${file} ${name}`);
    assert.deepEqual(listed('code, kbd, samp, pre'), both('mono'), file);
    assert.doesNotMatch(css, /--signed: \d/, file);
    assert.equal(css.match(/font-family: var\(--(signed|wide)(-sans)?\)/g)?.length, 6, file);
  }
});

test('every part of a post with such a row has a key of its own', () => {
  const row = of(DOVE, 0x1f385).repeat(40);
  const parts = parsePost(`${row} **a** ${row}`, 'https://example.com').flat()[0]?.parts ?? [];
  const drawn = renderInline(parts, { link: () => null });
  assert.equal(drawn.length, 3);
  const keys = drawn.map((part) => (part as { key: string | null }).key);
  assert.ok(keys.every(Boolean));
  assert.equal(new Set(keys).size, 3);
});
