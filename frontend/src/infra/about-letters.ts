import type { AboutBlock } from './about-blocks.ts';

export const FULL_WIDTH = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\u{1f000}-\u{3ffff}]/u;
export const NEVER_FIRST = /[\u3001\u3002\u300d\u300f\u30fc\uff01\uff09\uff0c\uff1f]/;

const PLAIN_MONO = 0.618;
const PLAIN: { first: string; sans: string; serif: string }[] = [
  { first: '!', sans: '22 35 48 63 80 62 18 28 28 43 56 20 42 20 38 68 35 62 62 62 63 60 55 61 60 30 30 55 54 55 56 91 67 67 71 71 60 57 70 70 25 57 62 55 86 73 74 63 74 67 64 56 69 66 94 61 60 55 35 36 35 43 56 25 55 59 54 59 55 32 59 58 23 25 55 26 86 56 57 59 59 34 51 33 58 54 82 55 54 52 39 27 39 53', serif: '33 43 65 61 95 77 26 38 38 47 65 27 38 27 47 63 43 56 56 60 54 59 50 60 59 32 32 65 65 65 48 97 68 67 69 75 66 60 76 82 39 52 70 61 93 78 82 63 82 70 58 68 76 68 105 71 65 60 38 47 38 65 65 50 54 60 51 61 54 35 55 63 30 29 56 30 94 63 60 61 60 43 48 37 61 52 79 54 51 47 43 38 43 65' },
  { first: 'а', sans: '55 60 54 46 63 60 77 51 60 60 54 57 74 59 59 58 61 56 49 54 73 53 61 56 81 84 60 72 51 56 79 52', serif: '54 61 56 47 60 60 84 49 65 65 58 58 75 64 60 64 62 51 53 52 76 54 64 60 93 93 60 80 53 53 85 56' },
  { first: 'α', sans: '60 60 52 57 51 44 60 58 28 57 55 61 52 46 58 66 59 60 62 50 55 71 53 67 76', serif: '64 58 55 58 51 41 58 59 32 56 52 59 56 45 59 60 58 60 61 49 55 79 51 73 75' }
];
const PLAIN_OTHER: [RegExp, sans: number, serif: number][] = [
  [/\u00a0|\u202f/, 0.25, 0.25],
  [/[‘’·•°ІіїιΙłІ]/, 0.32, 0.4],
  [/[“”„…–]/, 0.58, 0.8],
  [/[ЖМФ]/, 0.9, 1],
  [/[ШЩЮЫ]/, 1, 1.12],
  [/[\u0450-\u052f]/, 0.6, 0.66],
  [/[\u0400-\u045f]/, 0.72, 0.82],
  [/[Α-Ω]/, 0.7, 0.75],
  [/[\u0530-\u058f\u10a0-\u10ff]/, 0.63, 0.63],
  [/[\u0590-\u05ff]/, 0.65, 0.6],
  [/[\u0600-\u06ff]/, 0.5, 0.5],
  [/[\u0e00-\u0e7f]/, 0.61, 0.61],
  [/[\u00c0-\u024f]/, 0.65, 0.7]
];
const KERNED = 1.01;
const measured = (face: 'sans' | 'serif') =>
  new Map(PLAIN.flatMap((list) => list[face].split(' ').map((n, i): [string, number] => [String.fromCharCode(list.first.charCodeAt(0) + i), (Number(n) / 100) * KERNED])));
export const HEAVIER = { sans: 1.07, serif: 1.12 };
const seen = { sans: measured('sans'), serif: measured('serif'), mono: new Map<string, number>() };

function plainOther(letter: string, face: 'sans' | 'serif' | 'mono'): number {
  if (/[\p{M}\p{Emoji_Modifier}\u200b-\u200d\u2060\ufeff]/u.test(letter)) return 0;
  if (/[\uac00-\ud7af]/.test(letter)) return face === 'serif' ? 1 : 0.87;
  if (FULL_WIDTH.test(letter)) return /\p{Extended_Pictographic}/u.test(letter) ? 1.43 : 1;
  if (face === 'mono') return PLAIN_MONO;
  const base = letter.normalize('NFD').charAt(0);
  const known = base === letter ? undefined : seen[face].get(base);
  if (known !== undefined) return known;
  const [, sans, serif] = PLAIN_OTHER.find(([some]) => some.test(base)) ?? [null, 0.95, 1];
  return face === 'serif' ? serif : sans;
}

export function plainLetter(letter: string, font: AboutBlock['font']): number {
  const face = font === 'mono' || font === 'serif' ? font : 'sans';
  const known = seen[face].get(letter) ?? plainOther(letter, face);
  seen[face].set(letter, known);
  return known;
}

export const plainSpace = (font: AboutBlock['font']): number => (font === 'mono' ? PLAIN_MONO : 0.25);

const HEAVY = {
  sans: [0.78, 0.73, 0.77, 0.76, 0.66, 0.63, 0.78, 0.74, 0.33, 0.65, 0.72, 0.6, 0.95, 0.77, 0.82, 0.69, 0.81, 0.74, 0.72, 0.65, 0.75, 0.77, 1.06, 0.74, 0.7, 0.64],
  serif: [0.79, 0.79, 0.75, 0.86, 0.75, 0.7, 0.84, 0.94, 0.48, 0.63, 0.85, 0.72, 1.05, 0.87, 0.88, 0.75, 0.88, 0.83, 0.68, 0.73, 0.86, 0.79, 1.16, 0.84, 0.76, 0.72]
};
const HEAVY_OTHER: [RegExp, sans: number, serif: number][] = [
  [/\d/, 0.75, 0.75],
  [/[.,:;'!|()[\]‘’“”·•°ІЈΙ]/, 0.48, 0.48],
  [/[-‐/"*{}^]/, 0.55, 0.55],
  [/[–~=+_<>$#?&]/, 0.77, 0.87],
  [/[ÐØÞĐĦŁŊ]/, 0.82, 0.88],
  [/[ЖМФШЩЫЮЉЊ]/, 1.09, 1.32],
  [/[\u0400-\u045f]/, 0.85, 0.95],
  [/[Α-Ω]/, 0.94, 1.05],
  [/[\u0590-\u05ff]/, 0.96, 0.96],
  [/[\u0600-\u06ff\u0e00-\u0e7f]/, 0.68, 0.68]
];
export const SPACE = /[^\S\u00a0\u202f\ufeff]|[\u00ad\u200b]/;
export const BREAKS_AFTER = /[-‐–—…?]/;
const WIDEST = 1.17;
const MONO = 0.65;
const FULL = 1.03;
const EMOJI = 1.36;

function heavy(letter: string, font: AboutBlock['font']): number {
  if (/[\p{M}\p{Emoji_Modifier}\u200d]/u.test(letter)) return 0;
  if (/\p{Extended_Pictographic}/u.test(letter)) return EMOJI;
  if (FULL_WIDTH.test(letter)) return FULL;
  if (font === 'mono') return MONO;
  const base = letter.normalize('NFD').charAt(0);
  const face = font === 'serif' ? 'serif' : 'sans';
  const [, sans, serif] = HEAVY_OTHER.find(([some]) => some.test(base)) ?? [null, WIDEST, WIDEST];
  return HEAVY[face][base.charCodeAt(0) - 65] ?? (face === 'serif' ? serif : sans);
}

export function longestTitleWord(title: string, font: AboutBlock['font']): number {
  let longest = 0;
  let word = 0;
  let last = ' ';
  for (const letter of title.toUpperCase().normalize('NFC')) {
    const space = SPACE.test(letter);
    const px = space || last === '\u200d' ? 0 : heavy(letter, font);
    const full = FULL_WIDTH.test(letter) || FULL_WIDTH.test(last);
    if (space || (px > 0 && (BREAKS_AFTER.test(last) || (full && !NEVER_FIRST.test(letter))))) word = 0;
    word += px;
    longest = Math.max(longest, word);
    last = letter;
  }
  return longest;
}
