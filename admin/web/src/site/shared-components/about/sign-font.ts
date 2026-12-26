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
const BESIDE_SIGN = /(?!\ud83c[\udd70\udd71\udd7e\udd7f])[\ud83c-\ud83e][\udc00-\udfff]\ufe0f?$/;
const IN_TEXT_FONT = '\\u2122\\u2194\\u2196-\\u2199\\u23cf\\u24c2\\u25b6\\u25c0\\u2611\\u2660\\u2663\\u2665\\u2666\\u26a0\\u2708\\u2934\\u2935';
const PLAIN = new RegExp(`(?=\\p{Emoji})(?![\\p{Emoji_Presentation}${IN_TEXT_FONT}])[\\u2000-\\u3fff\\u{1f202}\\u{1f237}](?!\\ufe0f|${TONE})`, 'u');
const IN_SANS = new RegExp(`[${IN_TEXT_FONT}\\u{1f170}\\u{1f171}\\u{1f17e}\\u{1f17f}](?!\\ufe0f|${TONE})`, 'u');
const RARE = /[\p{Cn}\p{Co}\u1100-\u11ff\u20c0-\u20ff\u2180-\u218f\u2427-\u243f\u275f\u2b4d-\u2b4f\u2b51-\u2b54\u2b56-\u2fff\u3004\u3018-\u3020\u302a-\u302f\u303c-\u3040\u30a0\u31c0-\u31ff\u32cc-\u32cf\u3377-\u337a\u33de\u33df\u33ff\ua640-\uabff\ud7b0-\ud7ff\uf900-\ufaff\ufbc0-\ufbd2\ufd40-\ufdcf\ufdfe\ufdff\u{10000}-\u{1efff}]/u;
const HANGUL = /\p{Script=Hangul}/u;
const EAST_MARK = /[\u3000-\u303f\u30fb\u3200-\u33ff\uff00-\uffef]/;

export const SIGNS_MOST = 30;
export const SIGN_MS = 0.7;
export const SIGN_FACE = '[font-family:var(--signed)] [&_.font-code]:[font-family:var(--signed)]';
export const SANS_SIGN_FACE = '[font-family:var(--signed-sans)]';

export type Signs = 'as ever' | 'named' | 'named in sans' | 'late';

function flagTest(): (pair: string) => boolean {
  try {
    const flag = new RegExp('^\\p{RGI_Emoji_Flag_Sequence}$', 'v');
    return (pair) => flag.test(pair);
  } catch {
    return () => true;
  }
}

const isFlag = flagTest();

const mixesFonts = (text: string): boolean => RARE.test(text) || (HANGUL.test(text) && EAST_MARK.test(text));

function count(text: string): { found: number; stubborn: number; led: boolean } {
  let led = PLAIN.test(text);
  let found = 0;
  let stubborn = 0;
  let tones = 0;
  let loose = false;
  if (!SOME.test(text)) return { found, stubborn, led };
  for (const { index, groups: { sign, marks } = {} } of text.matchAll(SIGN)) {
    if (!sign) continue;
    const pair = PAIR.test(sign);
    const tone = LONE_TONE.test(sign);
    if (tone && !BESIDE_SIGN.test(text.slice(Math.max(0, index - 3), index))) {
      led ||= found + stubborn > 0;
      loose = true;
    }
    if (marks || (pair && !isFlag(sign))) stubborn += 1;
    else if (tone || (!pair && !WHOLE.test(sign))) found += 1;
    if (tone && !marks) tones += 1;
  }
  return { found, stubborn, led: led || (loose && found + stubborn > tones) || (found > SIGNS_MOST && mixesFonts(text)) };
}

const onSpace = (text: string): number => (SPACE.test(text) ? (text.match(ON_SPACE)?.length ?? 0) : 0);

export function lateSigns(text: string): number {
  if (WEBKIT) return onSpace(text);
  const { found, stubborn, led } = count(text);
  return led ? found + stubborn : stubborn;
}

export function signsIn(text: string): Signs {
  if (WEBKIT) return onSpace(text) > SIGNS_MOST ? 'late' : 'as ever';
  const { found, stubborn, led } = count(text);
  if (found + stubborn <= SIGNS_MOST) return 'as ever';
  if (found <= SIGNS_MOST || led) return 'late';
  return IN_SANS.test(text) ? 'named in sans' : 'named';
}

export function signFace(signs: Signs): string {
  if (signs === 'named') return SIGN_FACE;
  return signs === 'named in sans' ? SANS_SIGN_FACE : '';
}
