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
const AS_TEXT = '\ufe0e';
const PAIR = /^\p{RI}{2}/u;
const HALF = /^\p{RI}/u;
const SQUARE = /^[\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}\u{1f202}\u{1f237}]/u;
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
const STRETCH = new RegExp(`${SIGN.source}|(?=\\p{Emoji})[\\u2000-\\u3fff]\\ufe0f|[#*\\d]\\ufe0f?\\u20e3|(?<plain>${PLAIN})|(?<sans>${IN_SANS})|\\p{Emoji_Presentation}|\\n|(?<letter>(?!\\ufe0f)[\\p{L}\\p{M}])`, 'gu');
const ALPHABETS =
  'Latin Greek Cyrillic Armenian Hebrew Arabic Syriac Thaana Nko Devanagari Bengali Gurmukhi Gujarati Oriya Tamil Telugu Kannada Malayalam Sinhala Thai Lao Tibetan Myanmar Georgian Ethiopic Cherokee Canadian_Aboriginal Khmer Mongolian Hangul Hiragana Katakana Han'.split(' ');
const PAIRED = /[()<>[\]{}\u00ab\u00bb\u2018-\u201f]/;
const LOOK = '(?<look>\\*\\*|__|~~|\\x60)';
const TEXT_SIGNS = '\\u203c\\u2049\\u2639\\u263a\\u3030\\u303d';
const LED = `(?=\\p{Emoji})(?![\\p{Emoji_Presentation}\\p{Emoji_Modifier_Base}${IN_TEXT_FONT}${TEXT_SIGNS}])[\\u2000-\\u3fff\\u{1f202}\\u{1f237}](?![\\ufe0f\\u200d\\u20e3]|${TONE})`;
const TURN = new RegExp(
  `${SIGN.source}|(?=\\p{Emoji})[\\u2000-\\u3fff]\\ufe0f|${LOOK}|(?<wave>[\\u3030\\u303d])|[\\p{Emoji_Presentation}\\p{Emoji_Modifier_Base}]|[#*\\d]\\ufe0f?\\u20e3|(?<plain>${LED})|(?<line>\\n)|(?<letter>[a-z\\u00aa-\\u1fff\\u3041-\\ud7a3\\uf900-\\ufefc])`,
  'giu'
);
const HAS_LED = new RegExp(LED, 'u');
const TEXT_FONTS: [RegExp, RegExp][] = [
  [/[\u23ed-\u23ef\u23f1\u23f2\u23f8-\u23fa\u26c8\u26cf\u26d1\u26d3\u26e9\u26f0\u26f1\u26f4\u26f7\u26f8]/, /[\u2139\u2195\u21a9\u21aa\u2328\u23ed-\u23ef\u23f1\u23f2\u23f8-\u23fa\u25aa\u25ab\u25fb\u25fc\u2600-\u2604\u260e\u2618\u2620\u2622\u2623\u2626\u262a\u262e\u262f\u2638\u2640\u2642\u265f\u2668\u267b\u267e\u2692\u2694-\u2697\u2699\u269b\u269c\u26a7\u26b0\u26b1\u26c8\u26cf\u26d1\u26d3\u26e9\u26f0\u26f1\u26f4\u26f7\u26f8\u2702\u2709]/],
  [/[\u2328\u2604\u2618\u2620\u2622\u2623\u2626\u262a\u262e\u2638\u265f\u267e\u2692\u2694-\u2697\u2699\u269b\u269c\u26b0\u26b1\u2709]/, /[\u2195\u21a9\u21aa\u2328\u25aa\u25ab\u25fb\u25fc\u2600-\u2604\u260e\u2618\u2620\u2622\u2623\u2626\u262a\u262e\u262f\u2638\u2640\u2642\u265f\u2668\u267b\u267e\u2692\u2694-\u2697\u2699\u269b\u269c\u26b0\u26b1\u2702\u2709\u270f\u2712\u2714\u2716\u271d\u2721\u2733\u2734\u2744\u2747\u2763\u2764\u27a1]/],
  [/[\u2139\u26a7]/, /[\u2139\u2195\u21a9\u21aa\u2328\u23f8\u23fa\u25aa\u25ab\u25fb\u25fc\u2600-\u2604\u260e\u2618\u2620\u2622\u2623\u2626\u262a\u262e\u262f\u2638\u2640\u2642\u265f\u2668\u267b\u267e\u2692\u2694-\u2697\u2699\u269b\u269c\u26a7\u26b0\u26b1\u2b05-\u2b07]/],
  [/[\u25fb\u25fc\u2600-\u2603\u260e\u2668\u267b\u2b05-\u2b07\u3030\u303d]/, /[\u25aa\u25ab\u25fb\u25fc\u2600-\u2603\u260e\u2640\u2642\u2668\u267b\u2702\u27a1\u2b05-\u2b07\u3297\u3299]/],
  [/[\u2702\u270f\u2712\u2714\u2716\u271d\u2721\u2733\u2734\u2744\u2747\u2763\u2764\u27a1]/, /[\u2195\u260e\u2702\u2709\u270f\u2712\u2714\u2716\u271d\u2721\u2733\u2734\u2744\u2747\u2763\u2764\u27a1]/],
  [/[\u2195\u262f]/, /[\u2195\u25fb\u25fc\u260e\u262f\u2640\u2642\u2668\u2716\u2747\u27a1\u2b05-\u2b07]/],
  [/[\u21a9\u21aa\u25aa\u25ab]/, /[\u21a9\u21aa\u25aa\u25ab]/],
  [/[\u2640\u2642]/, /[\u2640\u2642\u3297\u3299]/]
];
const RIGHT = [0x590, 0x600];
const SCRIPTS: [number, RegExp][] = [
  [0x41, /[a-z\u00aa\u00ba\u00c0-\u024f\u1e00-\u1eff]/i],
  [0x370, /[\u0370-\u03ff\u1f00-\u1fff]/],
  [0x400, /[\u0400-\u052f]/],
  [0x590, /[\u0591-\u05f4\ufb1d-\ufb4f]/],
  [0x600, /(?![\u060c\u061b\u061f\u0640\u0660-\u0669])[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/],
  [0x900, /(?![\u0964\u0965])[\u0900-\u097f]/],
  [0x980, /[\u0980-\u09ff]/],
  [0xb80, /[\u0b80-\u0bff]/],
  [0xe00, /(?!\u0e3f)[\u0e00-\u0e7f]/],
  [0x3041, /[\u3041-\u309f]/],
  [0x30a0, /(?![\u30fb\u30fc])[\u30a0-\u30ff\u31f0-\u31ff]/],
  [0x3400, /[\u3400-\u9fff\uf900-\ufaff]/],
  [0xac00, /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/]
];
const HANDS = /^\p{Emoji_Modifier_Base}/u;
const DRAWN = /^[\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}]/u;
const RARE = /[\p{Cn}\p{Co}\u0528-\u052d\u0588\u06e6\u06ef\u0830\u0890\u0891\u08e2\u09fc\u0a05\u0c5c\u0cdc\u0cdd\u0ce0\u0ce7\u0d00-\u0d7f\u0de6-\u0def\u0e86\u0e89\u0e8c\u0e8e-\u0e93\u0e98\u0ea0\u0ea2\u0ea8\u0ea9\u0eac\u0ede\u0edf\u1065\u1077\u10a0-\u10cf\u1100-\u11ff\u16f0-\u16f8\u1740\u180e-\u1810\u1b4c-\u1b7f\u1bae\u1c80-\u1cff\u20c0-\u20ff\u2180-\u218f\u2427-\u243f\u2700\u275f\u2760\u27ce\u27cf\u2b4d-\u2b4f\u2b51-\u2b54\u2b56-\u2fff\u3004\u3018-\u3020\u302a-\u302f\u303c-\u3040\u30a0\u30f7-\u30fa\u3100-\u312f\u31a0-\u31ff\u321d\u321e\u3250-\u3252\u327c-\u327e\u32cc-\u32cf\u3377-\u337a\u33de\u33df\u33ff\u9fa6-\uabff\ud7b0-\ud7ff\uf900-\ufdff\ufe36\u{10000}-\u{1efff}]/u;
const MARKS = /(?:(?![\ufe0f\u20e3])\p{M})+/gu;
const LETTER = /\p{L}/u;
const HAND_TONES = new RegExp(`\\p{Emoji_Modifier_Base}\\ufe0f?${TONE}`, 'gu');
const LOOSE_TONE = new RegExp(`[^\\n\\u{1f000}-\\u{1faff}]${TONE}`, 'u');
const LETTER_MARKS = /\p{L}(?:(?![\ufe0e\ufe0f\u20e3])\p{M})+/gu;
const MARK_RUN = /(?<sign>\p{Emoji_Modifier_Base}\ufe0f?\p{EMod}|(?![#*\d\p{RI}])\p{Emoji}\ufe0f?)?(?<run>(?:(?!\ufe0f)\p{M}|\u200d)+)/gu;
const ALL_AS_TEXT = /^\ufe0e+$/;
const JOINER = '\u200d';
const CIRCLE_OR_KEYCAP = /[\u20dd\u20e3]/;
const TONED_SQUARE = new RegExp(`[\\u{1f170}\\u{1f171}\\u{1f17e}\\u{1f17f}\\u{1f202}\\u{1f237}]\\ufe0f?${TONE}`, 'u');
const MORE_THAN_MARKS = /\u200d|\ufe0e|[\u20dd-\u20e4]/;
const OFF_SIGN = /^[\p{L}\p{M}\s]?$/u;
const OWN_MARK = /(?![\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f])\p{M}/u;
const OWN_MARKS = new RegExp(OWN_MARK.source, 'gu');
const NO_FONT = /(?=\p{M})[\u1ab0-\u1aff\u1dd0-\u1dd2\u1dda\u1de7-\u1df4\u1df6-\u1dfa\u1dfc\u1dfd\u0897-\u089f\u08ca-\u08d4\u08da-\u08df\u09fe\u0cf3\u0d81\u0eba\u0ece\u1cd1\u1cd4-\u1cd6\u1cd8\u1cdb\u1cde\u1cdf\u1ce1-\u1ced\u1cf7\ua69e\ua8e0-\ua8f1\u{101fd}\u{10d69}-\u{10d6d}\u{10efa}-\u{10f85}\u{110c2}\u{111ce}\u{111cf}\u{11241}\u{113b8}-\u{113e2}\u{1182c}-\u{11b67}\u{11ef3}-\u{1612f}\u{16fe4}-\u{16ff1}\u{1cf00}-\u{1daaf}\u{1e08f}\u{1e2ae}\u{1e5ee}-\u{1e6f5}]/u;
const MARKED_SQUARE = /^[\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}\u{1f202}\u{1f237}]\ufe0f?(?![\u0300-\u036f\ufe0e\ufe0f])[\p{M}\u200d]/u;
const OWN_ALPHABET =
  /^(?:[\u1d00-\u1da2\u1da4-\u1fff\u2071-\u2184\u2c60-\u2c7f\ua640-\ua697\ua720-\ua78e\ufb00-\ufb05][\u0300-\u036f]+|[\u3041-\u309f\u31f0-\u31ff\uff66-\uff9d][\u3099\u309a]+|[\u0f00-\u0fff]+|[\u1000-\u109f\ua9e0-\ua9ff\uaa60-\uaa7f]+|[\u1200-\u139f\u2d80-\u2ddf\uab01-\uab2f]+|[\u1800-\u18af]+|[\ufb1d-\ufb4f][\u0591-\u05c7]+|[\u0750-\u077f\ufb50-\ufdff\ufe70-\ufefc][\u0610-\u06ed]+)$/;
const TEXT_AFTER_TEXT = /(?<=[\u{1f000}-\u{1faff}]\ufe0e)(?:(?=\p{Emoji})[\0-\u3fff\u{1f202}\u{1f237}]\ufe0e)+(?![\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}](?!\ufe0e))/gu;
const ONE_CODE = /^\P{RI}$/u;
const HANGUL = /\p{Script=Hangul}/u;
const EAST_MARK = /[\u3000-\u303f\u30fb\u3200-\u33ff\uff00-\uffef]/;

const STRETCH_MS = 1.2;
const TEXT_LOOK = 8;
const PAGE_MS = 200;
const PAGE_WHILE = 1_000;
const PARTED_MOST = 500;

export const SIGNS_MOST = 30;
export const SIGN_MS = 0.7;
export const FACES = {
  'as ever': '',
  late: '',
  parts: '[font-family:var(--signed)] [&_.font-code]:[font-family:var(--signed)]',
  named: '[font-family:var(--signed)] [&_.font-code]:[font-family:var(--signed)]',
  wide: '[font-family:var(--wide)] [&_.font-code]:[font-family:var(--wide)]',
  'named in sans': '[font-family:var(--signed-sans)]',
  'wide in sans': '[font-family:var(--wide-sans)]'
};

export const PARTS = { mark: '[font-family:var(--unsigned)]', wide: '[font-family:var(--wide)]' };

export type Signs = keyof typeof FACES;

export interface SignPart {
  text: string;
  face?: keyof typeof PARTS;
}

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

const alphabets = new Map<string, string>();
function alphabetOf(letter: string): string {
  let own = alphabets.get(letter);
  if (own === undefined) {
    own = ALPHABETS.find((name) => new RegExp(`\\p{Script=${name}}`, 'u').test(letter)) ?? '';
    alphabets.set(letter, own);
  }
  return own;
}

const pagesOf = (marks: string): number => new Set(Array.from(marks, (mark) => pageOf(mark.codePointAt(0) ?? 0))).size;

const sitsOnSign = (sign: string, run: string): boolean => (run === JOINER ? sign !== '' : SOME.test(sign) && (run.length === 1 && CIRCLE_OR_KEYCAP.test(run) ? !LONE_TONE.test(sign) : !MORE_THAN_MARKS.test(run) && pagesOf(run) === 1));

function oddlyJoined(text: string): boolean {
  if (CIRCLE_OR_KEYCAP.test(text) && TONED_SQUARE.test(text)) return true;
  if (LOOSE_TONE.test(text.replace(HAND_TONES, '\n')) || (text.match(LETTER_MARKS) ?? []).some((marked) => looseMark(marked) && !OWN_ALPHABET.test(marked))) return true;
  const runs = Array.from(text.replace(LETTER_MARKS, 'a').matchAll(MARK_RUN), ({ groups: { sign = '', run = '' } = {} }) => ({ sign, run })).filter(({ run }) => !ALL_AS_TEXT.test(run));
  if (!runs.length) return false;
  const loose = runs.map(({ run }) => run.replace(JOINER, '')).join('');
  return !runs.every(({ sign, run }) => sitsOnSign(sign, run)) || pagesOf(loose + (text.match(OWN_MARKS) ?? []).join('')) > 1;
}

function slowStretches(text: string): number {
  if (oddlyJoined(text)) return 0;
  let slow = 0;
  let own = 0;
  let quick = false;
  let open = '';
  let alphabet = '';
  let end = 0;
  let start = 0;
  let tones = false;
  const close = () => {
    open = '';
    own = 0;
    quick = false;
  };
  const add = (cost: number) => {
    if (quick) return;
    slow += cost;
    own += cost;
  };
  const marked = ([first]: string, onSign: boolean) => {
    if (!first) return;
    const skips = !own && NO_FONT.test(first);
    const next = alphabetOf(first);
    if (next && alphabet && next !== alphabet) close();
    else if (onSign && OWN_MARK.test(first)) {
      slow -= own;
      own = 0;
      quick = true;
    }
    quick ||= skips;
    alphabet = next || alphabet;
  };
  for (const { 0: found, index, input, groups = {} } of text.replace(TEXT_AFTER_TEXT, '').matchAll(STRETCH)) {
    const { sign = '', marks = '', plain: heart = '', sans, letter } = groups;
    const beside = index === end;
    end = index + found.length;
    if (open === 'text' && (!beside || !sign || LONE_TONE.test(sign))) close();
    if (letter) marked(letter, !OFF_SIGN.test(input[index - 1] ?? ''));
    quick ||= !own && MARKED_SQUARE.test(input.slice(index, end + 2));
    if (sans || letter || (heart && !HANDS.test(heart))) continue;
    const tone = LONE_TONE.test(sign);
    if (SQUARE.test(sign) || (PAIR.test(sign) && !isFlag(sign)) || (tone && index !== start && !(tones && beside))) {
      marked(marks, true);
      continue;
    }
    const kind = sign && !tone && marks.startsWith(AS_TEXT) && ONE_CODE.test(sign) ? 'text' : !sign || HANDS.test(sign) || (isWhole(sign) && (PAIR.test(sign) || !HALF.test(sign))) ? '' : 'plain';
    if (!kind || (kind !== open && (open || kind === 'text'))) close();
    if (kind && kind !== open) {
      add(kind === 'text' ? TEXT_LOOK : 1);
      tones = tone && index === start;
    } else if ((tones &&= tone && beside) && marks) add(1);
    open = kind;
    if (!kind) start = end;
    marked(marks, Boolean(kind));
    if (kind === 'text' && marks !== AS_TEXT) close();
  }
  return slow;
}

function* hearts(text: string): Generator<{ at: number; sign: string; coloured: boolean }> {
  if (!HAS_LED.test(text)) return;
  let script = 0;
  let coloured = false;
  let fonts: RegExp[] = [];
  let seen = '';
  const start = (next = script) => {
    script = next;
    coloured = false;
    fonts = [];
    seen = '';
  };
  const drawn = (sign: string) => {
    const font = TEXT_FONTS.find(([its]) => its.test(sign))?.[1];
    if (font && !fonts.includes(font)) fonts.push(font);
    if (!seen.includes(sign)) seen += sign;
  };
  for (const { index: at, groups = {} } of text.matchAll(TURN)) {
    const { sign, marks, plain, wave, line, look, letter } = groups;
    if (sign) {
      if (DRAWN.test(sign)) continue;
      if (marks || isWhole(sign) || HANDS.test(sign) || PAIR.test(sign)) start();
      else coloured = true;
    } else if (plain) {
      const own = coloured && !seen.includes(plain) && !fonts.some((font) => font.test(plain));
      yield { at, sign: plain, coloured: own };
      if (!own) drawn(plain);
    } else if (wave) drawn(wave);
    else if (line || look) start(0);
    else if (!letter) start();
    const next = letter ? SCRIPTS.find(([, its]) => its.test(letter))?.[0] : 0;
    if (!next) continue;
    if ((script && script !== next) || RIGHT.includes(next)) start(next);
    else script = next;
  }
}

const onSpace = (text: string): number => (SPACE.test(text) ? (text.match(ON_SPACE)?.length ?? 0) : 0);

const parted = new Set<string>();
let since = -Infinity;
let spent = 0;

function holdsUp(text: string, slow: number, drawn: boolean): boolean {
  if (parted.has(text)) return true;
  const now = performance.now();
  if (now - since > PAGE_WHILE) {
    since = now;
    spent = 0;
  }
  const over = spent + slow * STRETCH_MS > PAGE_MS;
  if (!drawn) return over;
  if (!over) spent += slow * STRETCH_MS;
  else {
    parted.add(text);
    if (parted.size > PARTED_MOST) parted.delete(parted.values().next().value!);
  }
  return over;
}

function looks(text: string): { signs: Signs; slow: number } {
  if (WEBKIT) return { signs: onSpace(text) > SIGNS_MOST ? 'late' : 'as ever', slow: 0 };
  const { signs } = count(text);
  return { signs, slow: mayTurn(text, signs) ? slowStretches(text) : 0 };
}

export function signsIn(text: string, drawn = true): Signs {
  const { signs, slow } = looks(text);
  return slow > SIGNS_MOST && holdsUp(text, slow, drawn) ? 'parts' : signs;
}

export function steadySigns(text: string): Signs | null {
  const { signs, slow } = looks(text);
  return slow > SIGNS_MOST ? null : signs;
}

export function lateSigns(text: string): number {
  if (WEBKIT) return onSpace(text);
  const { found, stubborn, signs } = count(text);
  if (signs !== 'late') return stubborn;
  return signsIn(text, false) === 'parts' ? 0 : found + stubborn;
}

export const mayTurn = (text: string, signs: Signs): boolean => signs === 'late' || (signs === 'as ever' && text.includes(AS_TEXT));

export const signFace = (signs: Signs): string => FACES[signs];

export function signParts(text: string): SignPart[] {
  const own = Array.from(hearts(text)).flatMap(({ at, sign, coloured }) => (coloured ? [{ at, words: sign, face: 'wide' as const }] : []));
  const marked = Array.from(text.matchAll(SIGN)).flatMap(({ index, groups: { sign, marks } = {} }) => (sign && marks ? [{ at: index + sign.length, words: marks, face: 'mark' as const }] : []));
  const parts: SignPart[] = [];
  let done = 0;
  for (const { at, words, face } of [...own, ...marked].sort((a, b) => a.at - b.at)) {
    const last = parts.at(-1);
    if (last?.face === face && done === at) last.text += words;
    else {
      if (at > done) parts.push({ text: text.slice(done, at) });
      parts.push({ text: words, face });
    }
    done = at + words.length;
  }
  if (done < text.length) parts.push({ text: text.slice(done) });
  return parts;
}

export function wrapSigns(root: Element): void {
  const walk = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (walk.nextNode()) if (SOME.test((walk.currentNode as Text).data)) found.push(walk.currentNode as Text);
  for (const node of found)
    node.replaceWith(
      ...signParts(node.data).map(({ text, face }) => {
        if (!face) return text;
        const box = root.ownerDocument.createElement('span');
        box.className = PARTS[face];
        box.dataset.signs = face;
        box.textContent = text;
        return box;
      })
    );
}
