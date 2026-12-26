const WEBKIT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const SOME = /[\ud83c-\ud83e]/;
const SPACE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/;
const ON_SPACE = /(?! )\p{Zs}[\p{M}\p{Cf}]+/gu;
const COLOURED = '[\\u{1f000}-\\u{1f201}\\u{1f203}-\\u{1f236}\\u{1f238}-\\u{1faff}]';
const TONE = '[\\u{1f3fb}-\\u{1f3ff}]';
const JOINED = `(?:\\u200d(?!\\p{RI})\\p{Emoji}\\ufe0f?${TONE}?)`;
const SIGN = new RegExp(
  `[\\u2000-\\u3fff]\\ufe0f?${TONE}?${JOINED}+|[\\u2000-\\u3fff]\\ufe0f?(?<=\\p{Emoji_Modifier_Base}\\ufe0f?)${TONE}|(?<sign>\\p{RI}{2}\\u200d?|${COLOURED}\\ufe0f?(?:(?<=\\p{Emoji_Modifier_Base}\\ufe0f?)${TONE})?[\\u{e0020}-\\u{e007f}]*${JOINED}*)(?<marks>(?:(?!\\ufe0f)\\p{M})*)`,
  'gu'
);
const WHOLE = new RegExp(`^(?:(?![\\p{RI}\\p{EMod}])\\p{Emoji_Presentation}|\\p{Emoji_Modifier_Base}\\ufe0f?${TONE}|[^][\\ufe0f\\u200d])`, 'u');
const PAIR = /^\p{RI}{2}/u;
const LONE_TONE = /^\p{EMod}/u;
const BESIDE_SIGN = /(?!\ud83c[\udd70\udd71\udd7e\udd7f\ude02\ude37])[\ud83c-\ud83e][\udc00-\udfff]\ufe0f?$/;
const BESIDE_SYMBOL = /[\u2000-\u3fff]$/;
const IN_TEXT_FONT = '\\u2122\\u2194\\u2196-\\u2199\\u23cf\\u24c2\\u25b6\\u25c0\\u2611\\u2660\\u2663\\u2665\\u2666\\u26a0\\u2708\\u2934\\u2935';
const PLAIN = `(?=\\p{Emoji})(?![\\p{Emoji_Presentation}${IN_TEXT_FONT}])[\\u2000-\\u3fff\\u{1f202}\\u{1f237}](?!\\ufe0f|${TONE})`;
const IN_SANS = `[${IN_TEXT_FONT}\\u{1f170}\\u{1f171}\\u{1f17e}\\u{1f17f}](?!\\ufe0f|${TONE})`;
const HAS_PLAIN = new RegExp(PLAIN, 'u');
const HAS_SANS = new RegExp(IN_SANS, 'u');
const KNOWN = /^(?:(?![*_`\u203c\u2049\u2639\u263a\u3030\u303d\u{1f202}\u{1f237}]|:[^\s:]+:)[\n -~\u00a0-\u017f\u0386-\u03ce\u0400-\u045f\u2010-\u2027\u20ac\u{e0020}-\u{e007f}\p{Emoji}\p{RI}]|\u200d|\ufe0f)*$/u;
const STEP = new RegExp(
  `${SIGN.source}|(?=\\p{Emoji})[\\u2000-\\u3fff]\\ufe0f|[#*\\d]\\ufe0f?\\u20e3|(?<plain>${PLAIN})|(?<sans>${IN_SANS})|\\p{Emoji_Presentation}|(?<line>\\n)|(?<letter>[a-z\\u00aa\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u045f])`,
  'giu'
);
const PAIRED = /[()<>[\]{}\u00ab\u00bb\u2018-\u201f]/;
const HANDS = /^\p{Emoji_Modifier_Base}/u;
const DRAWN = /^[\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}]/u;
const RARE = /[\p{Cn}\p{Co}\u0528-\u052d\u0588\u06e6\u06ef\u0830\u0890\u0891\u08e2\u09fc\u0a05\u0c5c\u0cdc\u0cdd\u0ce0\u0ce7\u0d00-\u0d7f\u0de6-\u0def\u0e86\u0e89\u0e8c\u0e8e-\u0e93\u0e98\u0ea0\u0ea2\u0ea8\u0ea9\u0eac\u0ede\u0edf\u1065\u1077\u10a0-\u10cf\u1100-\u11ff\u16f0-\u16f8\u1740\u180e-\u1810\u1b4c-\u1b7f\u1bae\u1c80-\u1cff\u20c0-\u20ff\u2180-\u218f\u2427-\u243f\u2700\u275f\u2760\u27ce\u27cf\u2b4d-\u2b4f\u2b51-\u2b54\u2b56-\u2fff\u3004\u3018-\u3020\u302a-\u302f\u303c-\u3040\u30a0\u30f7-\u30fa\u3100-\u312f\u31a0-\u31ff\u321d\u321e\u3250-\u3252\u327c-\u327e\u32cc-\u32cf\u3377-\u337a\u33de\u33df\u33ff\u9fa6-\uabff\ud7b0-\ud7ff\uf900-\ufdff\ufe36\u{10000}-\u{1efff}]/u;
const MARKS = /(?:(?![\ufe0f\u20e3])\p{M})+/gu;
const LETTER = /\p{L}/u;
const HANGUL = /\p{Script=Hangul}/u;
const EAST_MARK = /[\u3000-\u303f\u30fb\u3200-\u33ff\uff00-\uffef]/;

export const SIGNS_MOST = 30;
export const SIGN_MS = 0.7;
export const FACES = {
  'as ever': '',
  late: '',
  named: '[font-family:var(--signed)] [&_.font-code]:[font-family:var(--signed)]',
  wide: '[font-family:var(--wide)] [&_.font-code]:[font-family:var(--wide)]',
  'named in sans': '[font-family:var(--signed-sans)]',
  'wide in sans': '[font-family:var(--wide-sans)]'
};

export type Signs = keyof typeof FACES;

function flagTest(): (pair: string) => boolean {
  try {
    const flag = new RegExp('^\\p{RGI_Emoji_Flag_Sequence}$', 'v');
    return (pair) => flag.test(pair);
  } catch {
    return () => true;
  }
}

const isFlag = flagTest();
const pageOf = (code: number): number => (code >= 0x600 && code < 0x700 ? 12 : code < 0x590 ? 0 : code >> 7);
const sharesFont = (base: number, mark: number): boolean => (mark >= 0x300 && mark < 0x370 ? base > 0x40 && base < 0x530 : pageOf(base) === pageOf(mark) && base > 0x2ff);

const isWhole = (sign: string): boolean => (PAIR.test(sign) ? isFlag(sign) : !LONE_TONE.test(sign) && WHOLE.test(sign));

function looseMark(text: string): boolean {
  for (const { index, 0: marks } of text.matchAll(MARKS)) {
    const base = LETTER.test(text[index - 1] ?? '') ? text.charCodeAt(index - 1) : 0;
    if (![...marks].every((mark) => sharesFont(base, mark.charCodeAt(0)))) return true;
  }
  return false;
}

const mixesFonts = (text: string): boolean => RARE.test(text) || looseMark(text) || (HANGUL.test(text) && EAST_MARK.test(text));

const scriptOf = (letter: string): number => (letter < '\u0370' ? 1 : letter < '\u0400' ? 2 : 3);

function hues(text: string): Signs {
  const plain = HAS_PLAIN.test(text);
  if (!plain && !HAS_SANS.test(text)) return 'named';
  const unsure = plain ? 'late' : 'named in sans';
  if (!KNOWN.test(text)) return unsure;
  const hearts = [0, 0];
  const others = [0, 0];
  let script = 0;
  let led = 0;
  let crossed = PAIRED.test(text);
  for (const { groups = {} } of text.matchAll(STEP)) {
    const { sign, marks, plain: heart, sans, line, letter } = groups;
    if (heart) {
      hearts[led]! += 1;
      if (HANDS.test(heart)) led = 0;
    } else if (sign && LONE_TONE.test(sign)) return unsure;
    else if (sans || (sign && DRAWN.test(sign))) others[led]! += 1;
    else if (letter) {
      if (script && script !== scriptOf(letter)) {
        if (crossed) return unsure;
        led = 0;
      }
      script = scriptOf(letter);
    } else {
      led = sign && !marks && !isWhole(sign) && !HANDS.test(sign) && !PAIR.test(sign) ? 1 : 0;
      if (line) crossed = true;
    }
  }
  if (hearts[0] && hearts[1]) return 'late';
  const wide = plain ? hearts[1]! > 0 : !others[0];
  if (others[wide ? 0 : 1]) return wide ? 'wide in sans' : 'named in sans';
  return wide ? 'wide' : 'named';
}

function count(text: string): { found: number; stubborn: number; signs: Signs } {
  let found = 0;
  let stubborn = 0;
  if (!SOME.test(text)) return { found, stubborn, signs: 'as ever' };
  let mixed = false;
  let tones = 0;
  let loose = false;
  for (const { index, groups: { sign, marks } = {} } of text.matchAll(SIGN)) {
    if (!sign) continue;
    const tone = LONE_TONE.test(sign);
    const before = tone ? text.slice(Math.max(0, index - 3), index) : '';
    if (tone && !BESIDE_SIGN.test(before)) {
      mixed ||= found + stubborn > 0 || BESIDE_SYMBOL.test(before);
      loose = true;
    }
    if (marks || (PAIR.test(sign) && !isFlag(sign))) stubborn += 1;
    else if (!isWhole(sign)) found += 1;
    if (tone && !marks) tones += 1;
  }
  if (found + stubborn <= SIGNS_MOST) return { found, stubborn, signs: 'as ever' };
  mixed ||= found <= SIGNS_MOST || (loose && found + stubborn > tones) || mixesFonts(text);
  return { found, stubborn, signs: mixed ? 'late' : hues(text) };
}

const onSpace = (text: string): number => (SPACE.test(text) ? (text.match(ON_SPACE)?.length ?? 0) : 0);

export function lateSigns(text: string): number {
  if (WEBKIT) return onSpace(text);
  const { found, stubborn, signs } = count(text);
  return signs === 'late' ? found + stubborn : stubborn;
}

export function signsIn(text: string): Signs {
  if (WEBKIT) return onSpace(text) > SIGNS_MOST ? 'late' : 'as ever';
  return count(text).signs;
}

export const signFace = (signs: Signs): string => FACES[signs];
