import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import './alias.ts';

const { FACES, lateSigns, SIGNS_MOST, signFace, signsIn } = await import('../src/shared-components/about/sign-font.ts');
const { markedPieces, signPieces } = await import('../src/shared-components/direction-marks.ts');
const { cardBound, previewBound, textBound, wordsBound } = await import('../src/shared-components/text-bound.ts');
const { costOf, NO_LIMITS, plainWeight, roomOf, tooDear, waitOf, weightOf } = await import('../src/shared-components/about/drawing-cost.ts');
const { parsePost, renderInline } = await import('../src/app/board/post-format.ts');

const src = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');
const of = (...codes: number[]) => String.fromCodePoint(...codes);
const rows = (all: number[][]) => all.map((codes) => of(...codes));
const DOVE = 0x1f54a;
const HEART = 0x2764;
const NAMED = rows([[DOVE, 0x1f385], [DOVE, 0x1f385, HEART], [DOVE, 0x1f385, 0x2197], [0x1f1e6, 0x7d5], [0x1f336, 0x20], [0x200d, 0x1f1f0], [0x1f3fb], [0x1f34b, 0x1f3ff]]);
const LATE = rows([[0x1f3fb, 0x20], [0x1f171, 0x1f3fd], [0x1f3ff, DOVE], [DOVE, 0xb298, 0x3002], [DOVE, 0xa7c0], [DOVE, 0xfe0e], [DOVE, 0x301], [0x1f1f7, 0x1f1eb], [0x1f1eb, 0x1f1f7, 0x200d], [DOVE, 0x1f385, HEART, DOVE, HEART], [DOVE, 0x2a, 0x2a, HEART], [DOVE, HEART, 0x633], [0x3b1, DOVE, 0x62, HEART, 0xa]]);
const WIDE = rows([[DOVE, HEART], [DOVE, 0x1f170, 0x20], [DOVE, 0x20, 0x2600], [DOVE, 0x2197], [DOVE, HEART, 0x68, 0x74, 0x74, 0x70, 0x73, 0x3a, 0x2f, 0x2f, 0x61, 0x2e, 0x62, 0x20]]);
const BESIDE = rows([[0x2197], [0x2665], [0x25b6], [0x2611], [0x1f170], [0x1f17f]]);
const ODD = rows([[0x61, 0x5b0], [0x5d0, 0x301, 0x64b], [0x10a0], [0x3105], [0x1c90], [0x2187], [0x2b4d], [0x2bc6], [0x2ed5], [0x31e0], [0x33ff]]);
const ORDINARY = ['😂', '❤️', '❤', '👍🏻', '👋🏽', '🇫🇷', '🇯🇵🇧🇷', '👨‍👩‍👧', '👩🏽‍🚀', '🏳️‍🌈', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '❤️‍🔥', '1️⃣', '#️⃣', '☀️', '☀', '✌️', '✌🏽', '🕊️', '🌶️', '🕵️‍♂️', '🧑‍🤝‍🧑', '👁️‍🗨️', '™', '→', '★'];
const words = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(words).join('');
  return words((node as { props: { children: unknown } }).props.children);
};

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
  for (const row of [...NAMED, ...WIDE, ...LATE]) {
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
  for (const row of [...NAMED, ...WIDE, ...LATE].filter((row) => !/\p{Script=Nko}/u.test(row))) {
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
      tailwindcss({ ...config, content: [{ raw: `${names.map((name) => `font-${name}`).join(' ')} font-[650] ${Object.values(FACES).join(' ')}` }] })
    ]).process('@tailwind base; @tailwind utilities;', { from: undefined });
    const listed = (rule: string) => new RegExp(`${rule} ?\\{\\s*--signed: ([^;}]+);\\s*--signed-sans: ([^;}]+);\\s*--wide: ([^;}]+);\\s*--wide-sans: ([^;}]+)`).exec(css)?.slice(1);
    const both = (name: string) => {
      const plain = fonts[name] ?? [];
      return ['Signs', 'Wide Signs'].flatMap((font) => {
        const signed = plain.toSpliced(-1, 0, font).join(', ');
        return [signed, name === 'sans' ? signed : plain.join(', ')];
      });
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
