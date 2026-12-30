const START = 'xn--';
const DIGITS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const BASE = DIGITS.length;
const LAST_SIGN = 0x10ffff;
const LATIN = /\p{Script=Latin}/u;
const LIKE_LATIN = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;
const UNSEEN = /[\s\p{C}\p{DI}]/u;
const JOINERS = /[\u200c\u200d]/g;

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

export function inLetters(host: string): string {
  const labels = host.split('.').map((label) => {
    const name = label.startsWith(START) ? decoded(label.slice(START.length)) : label;
    if (name === null) return label;
    const latin = LATIN.test(name);
    return UNSEEN.test(latin ? name : name.replace(JOINERS, '')) || (latin && LIKE_LATIN.test(name)) ? label : name;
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
