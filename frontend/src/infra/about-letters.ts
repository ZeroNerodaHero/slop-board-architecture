import type { AboutBlock } from './about-blocks.ts';

export const FULL_WIDTH = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\u{1f000}-\u{3ffff}]/u;
export const NEVER_FIRST = /[\u3001\u3002\u300d\u300f\u30fc\uff01\uff09\uff0c\uff1f]/;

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
const SPACE = /[^\S\u00a0\u202f\ufeff]|[\u00ad\u200b]/;
const BREAKS_AFTER = /[-‐–—…?]/;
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
