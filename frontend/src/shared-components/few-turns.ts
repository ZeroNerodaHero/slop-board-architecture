const SHORT = 19;
const CODES = (signs: string) => new Set(Array.from(signs, (sign) => sign.charCodeAt(0)));
const CLOSING = CODES('!?,.:;/)]}\u060c\u061f');
const OPENING = CODES('([{');
const QUOTING = CODES('"\'');
const MARKED = 3;
const FACE_MOST = 900;

export function fewTurns(text: string): boolean {
  let face = 0;
  let turns = 0;
  let ems = 0;
  let marks = 0;
  let last = 0;
  let before = 0;
  let spaced = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x20 || code === 0x0a) {
      if (face !== 0 && face !== 1) turns += 1;
      face = 1;
      spaced = true;
      continue;
    }
    const arabic = (code >= 0x621 && code <= 0x64a) || (code >= 0x671 && code <= 0x6d3);
    if (code >= 0x64b && code <= 0x652) {
      marks += 1;
      if (spaced || code === last || marks >= MARKED || face !== 2) return false;
      last = code;
      continue;
    }
    const ascii = code > 0x20 && code < 0x7f;
    const emoji = code >= 0xd83c && code <= 0xdfff;
    if (!ascii && !arabic && !emoji && !(code >= 0x5d0 && code <= 0x5ea) && code !== 0x60c && code !== 0x61f) return false;
    if (spaced && !CLOSING.has(code) && !OPENING.has(before) && !(QUOTING.has(before) && OPENING.has(code))) ems = 0;
    ems += arabic ? 0.27 : 1;
    if (ems > SHORT) return false;
    const own = emoji ? face : ascii ? 1 : code < 0x600 ? 3 : 2;
    if (own !== face && face !== 0) turns += 1;
    face = own;
    marks = 0;
    last = code;
    before = code;
    spaced = false;
  }
  return turns <= FACE_MOST;
}
