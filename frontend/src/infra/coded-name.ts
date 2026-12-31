const START = 'xn--';
const DIGITS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const BASE = DIGITS.length;
const LAST_SIGN = 0x10ffff;
const LATIN = /\p{Script=Latin}/u;
const LIKE_LATIN = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;
const UNSEEN = /[\s\p{C}\p{DI}]/u;
const JOINERS = /[\u200c\u200d]/g;
const SIGNS_LIKE = {
  slash: '\u1735\u2041\u2044\u2215\u233f\u2571\u27cb\u29f6\u29f8\u2afb\u2afd\u31d2\u31d3\u{1d23a}',
  backslash: '\u2216\u244a\u2572\u27cd\u29f5\u29f9\u31d4\u{1d20f}\u{1d23b}',
  colon: '\u02d0\u02f8\u0589\u05c3\u0703\u0704\u0831\u1361\u1393\u16ec\u1803\u1809\u205a\u2236\ua789\u{1015b}\u{10af5}\u{11002}\u{11082}\u{11182}\u{1123a}\u{115be}\u{116ac}\u{11838}\u{1d108}',
  question: '\u0241\u0242\u0294\u061f\u2e2e',
  hash: '\u22d5\u2317\u266f\u29e3',
  percent: '\u0609\u060a\u066a\u2030\u2031\u2052',
  exclamation: '\u01c3',
  stop: '\u06d4\u0701\u0702\u166e\ua60e\u{10a50}\u{1d16d}',
  middleDot: '\u02d1\u0830\u0a76\u16eb\u2022\u2027\u2219\u22c5\u2e31\u2e33\ua78f\u{10101}\u{1091f}\u{11174}\u{111c7}\u{115c4}\u{116b9}',
  strokeOver: '\u0334-\u0338\u20d2\u20d3\u20d8-\u20da\u20e5\u20e6\u20ea\u20eb'
};
const LIKE_ADDRESS = new RegExp(`[${Object.values(SIGNS_LIKE).join('')}]`, 'u');
const JAPANESE = '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}';
const OWN_LETTERS = {
  '\\p{scx=Arabic}': '\u0660\u06f0',
  '\\p{scx=Devanagari}': '\u0903\u097d',
  '\\p{scx=Bengali}': '\u0983',
  '\\p{scx=Gurmukhi}': '\u0a03',
  '\\p{scx=Gujarati}': '\u0a83',
  '\\p{scx=Oriya}': '\u0b03',
  '\\p{scx=Tamil}': '\u0b83',
  '\\p{scx=Telugu}': '\u0c03',
  '\\p{scx=Kannada}': '\u0c83',
  '\\p{scx=Malayalam}': '\u0d03',
  '\\p{scx=Sinhala}': '\u0d83',
  '\\p{scx=Tibetan}': '\u0f7f',
  '\\p{scx=Myanmar}': '\u1038',
  '\\p{scx=Khmer}': '\u17c7',
  '\\p{scx=Cherokee}': '\u13ae\uab7e',
  '\\p{scx=Canadian_Aboriginal}': '\u1427',
  '\\p{scx=Coptic}': '\u2cc6\u2cc7',
  '\\p{scx=Tifinagh}': '\u2d51',
  '\\p{scx=Lisu}': '\ua4f8\ua4fd',
  '\\p{scx=Bamum}': '\ua6eb',
  '\\p{scx=Meetei_Mayek}': '\uabec',
  [JAPANESE]: '\u3033\u30bd\u30be\u30ce\u30f3\u4e36\u4e3f\u4e40\u4e41'
};
const AWAY_FROM_HOME = new RegExp(Object.entries(OWN_LETTERS).map(([own, signs]) => `(?:^|[^${own}])[${signs}](?:$|[^${own}])`).join('|'), 'u');
const MIDDLE_DOT_ALONE = /(?:^|[^l])\u00b7|\u00b7(?:$|[^l])/;
const JAPANESE_LETTER = `(?=[\\p{L}\\p{Nl}])[${JAPANESE}]`;
const KANA_DOT_ALONE = new RegExp(`(?:^|(?!${JAPANESE_LETTER})[^])\u30fb|\u30fb(?!${JAPANESE_LETTER})`, 'u');

function nextBias(delta: number, size: number, first: boolean): number {
  let left = Math.floor(delta / (first ? 700 : 2));
  left += Math.floor(left / size);
  let k = 0;
  for (; left > 455; k += BASE) left = Math.floor(left / 35);
  return k + Math.floor((36 * left) / (left + 38));
}

export function decoded(code: string): string | null {
  const cut = code.lastIndexOf('-');
  const out = code.slice(0, Math.max(cut, 0)).split('');
  let sign = 128;
  let bias = 72;
  let at = 0;
  for (let i = cut > 0 ? cut + 1 : 0; i < code.length;) {
    const was = at;
    let weight = 1;
    for (let k = BASE; ; k += BASE) {
      const digit = i < code.length ? DIGITS.indexOf(code[i]!) : -1;
      if (digit < 0) return null;
      i += 1;
      at += digit * weight;
      const least = Math.min(Math.max(k - bias, 1), 26);
      if (digit < least) break;
      weight *= BASE - least;
    }
    const size = out.length + 1;
    sign += Math.floor(at / size);
    if (!(sign <= LAST_SIGN)) return null;
    bias = nextBias(at - was, size, was === 0);
    at %= size;
    out.splice(at, 0, String.fromCodePoint(sign));
    at += 1;
  }
  return out.join('');
}

function readsAsAddress(name: string, catalan: boolean): boolean {
  return LIKE_ADDRESS.test(name) || AWAY_FROM_HOME.test(name) || (catalan ? MIDDLE_DOT_ALONE.test(name) : name.includes('\u00b7')) || KANA_DOT_ALONE.test(name);
}

export function inLetters(host: string): string {
  const catalan = host.endsWith('.cat');
  const labels = host.split('.').map((label) => {
    const name = label.startsWith(START) ? decoded(label.slice(START.length)) : label;
    if (name === null) return label;
    const latin = LATIN.test(name);
    return UNSEEN.test(latin ? name : name.replace(JOINERS, '')) || (latin && LIKE_LATIN.test(name)) || readsAsAddress(name, catalan) ? label : name;
  });
  return labels.join('.');
}

export function brokenName(host: string): boolean {
  const labels = host.split('.');
  if (!labels.some((label) => label.startsWith(START))) return false;
  const names = labels.map((label) => (label.startsWith(START) ? decoded(label.slice(START.length)) : label));
  if (names.includes(null)) return true;
  try {
    return new URL(`https://${names.join('.')}/`).hostname !== host;
  } catch {
    return true;
  }
}
