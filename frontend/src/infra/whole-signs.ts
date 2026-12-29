const signs = 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

export function pairStart(text: string, at: number): number {
  return isHigh(text.charCodeAt(at - 1)) && isLow(text.charCodeAt(at)) ? at - 1 : at;
}

export function signStart(text: string, at: number): number {
  if (at <= 0) return 0;
  if (at >= text.length) return text.length;
  return signs?.segment(text).containing(at)?.index ?? pairStart(text, at);
}

const JOINED = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u;

export function pastEmoji(text: string, at: number): number {
  if (at <= 0 || at >= text.length) return at;
  const sign = signs?.segment(text).containing(at);
  if (sign && sign.index < at && JOINED.test(sign.segment)) return sign.index + sign.segment.length;
  return pairStart(text, at) < at ? at + 1 : at;
}

export const noHalves = (text: string) => text.replace(/\p{Surrogate}/gu, '');

export const countPoints = (text: string) => [...text].length;

export function fitPoints(text: string, room: number): string {
  let left = room;
  let at = 0;
  for (const point of text) {
    if (left <= 0) return text.slice(0, signStart(text, at));
    left -= 1;
    at += point.length;
  }
  return text;
}
