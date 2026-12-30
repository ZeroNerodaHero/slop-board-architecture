export const CARD_W = 300;
export const CARD_INNER = CARD_W - 18;
export const PICTURES_MOST = 3;
const CARD_LEAST_W = 150;
const ROOM_REM = 14;
const PICTURE_MOST_H = 200;
const PICTURE_LEAST_H = 40;
const PICTURE_CLEAR_H = 110;
const ROW_H = [0, 0, 140, 110];
const SMALL_SIDE = 160;

export interface Sides {
  width: number;
  height: number;
}

export function pictureHeight(count: number, { width, height }: Sides, inner = CARD_INNER): number {
  if (count > 1) return ROW_H[Math.min(count, PICTURES_MOST)] ?? PICTURE_MOST_H;
  return Math.round(Math.min(PICTURE_MOST_H, Math.max(PICTURE_LEAST_H, (inner * height) / width)));
}

export function clearHeight(count: number, height: number): number {
  return count > 1 ? height : Math.min(height, PICTURE_CLEAR_H);
}

export interface Room {
  width: number;
  maxHeight: number;
}

export function roomLeft(row: { left: number; top: number; bottom: number }, page: Sides, gap: number, edge: number): Room {
  if (row.left - gap - CARD_W >= edge) return { width: CARD_W, maxHeight: page.height - 2 * edge };
  return { width: cardWidth(page.width - 2 * edge), maxHeight: Math.floor(Math.max(page.height - row.bottom, row.top) - gap - edge) };
}

export interface Shown {
  words: number;
  quote: number;
}

const LESS: Shown[] = [
  { words: 5, quote: 2 },
  { words: 4, quote: 2 },
  { words: 3, quote: 2 },
  { words: 2, quote: 2 },
  { words: 2, quote: 1 },
  { words: 1, quote: 1 },
  { words: 1, quote: 0 },
  { words: 0, quote: 0 }
];

export function fitCard(room: number, picture: { height: number; clear: number }, heightWith: (shown: Shown) => number): Shown & { height: number } {
  let rest = 0;
  let shown = LESS[0] ?? { words: 0, quote: 0 };
  for (shown of LESS) {
    rest = heightWith(shown);
    if (rest + picture.clear <= room) break;
  }
  return { ...shown, height: Math.max(0, Math.min(picture.height, Math.floor(room - rest))) };
}

export function cardWidth(room: number): number {
  return Math.max(CARD_LEAST_W, Math.min(CARD_W, Math.floor(room)));
}

export function leastHeight(rem: number, extra = 0): number {
  return ROOM_REM * rem + extra;
}

export function heightUnder(top: number, bottom: number, edge: number, rem: number, extra = 0): number {
  const under = bottom - edge - Math.max(edge, top);
  return under < leastHeight(rem, extra) ? bottom - 2 * edge : under;
}

export function hasSharper({ width, height }: Sides): boolean {
  return Math.min(width, height) === SMALL_SIDE && width < 2 * CARD_INNER;
}
