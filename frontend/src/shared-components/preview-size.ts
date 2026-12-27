export const CARD_W = 300;
export const CARD_INNER = CARD_W - 18;
export const PICTURES_MOST = 3;
const CARD_LEAST_W = 150;
const WORDS_REM = 11;
const PICTURE_MOST_H = 200;
const PICTURE_LEAST_H = 40;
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

export function cardWidth(room: number): number {
  return Math.max(CARD_LEAST_W, Math.min(CARD_W, Math.floor(room)));
}

export function heightUnder(top: number, bottom: number, edge: number, rem: number): number {
  const under = bottom - edge - Math.max(edge, top);
  return under < WORDS_REM * rem ? bottom - 2 * edge : under;
}

export function hasSharper({ width, height }: Sides): boolean {
  return Math.min(width, height) === SMALL_SIDE && width < 2 * CARD_INNER;
}
