export type Turn = -1 | 0 | 1;

export interface StripSpot {
  at: number;
  key: string | undefined;
  place: number;
  by: Turn;
}

export function stripSpot(was: StripSpot, at: number, key: string | undefined, count: number, loop: boolean, turn: Turn): StripSpot {
  if (was.at === at && was.key === key) return was;
  const far = at - was.at;
  const round = loop && Math.abs(far) === count - 1;
  const step = was.key === key || (Math.abs(far) !== 1 && !round) ? 0 : round && turn !== 0 ? turn : far > 0 ? 1 : -1;
  return { at, key, place: was.place + step, by: far === 0 ? 0 : step };
}

export interface StripTile {
  offset: number;
  index: number;
}

export function stripTiles(at: number, count: number, loop: boolean, by: Turn): StripTile[] {
  const pair = loop && count === 2;
  const left = pair && by === 1 ? [-1] : by === 0 ? [] : [-2 * by];
  const shown = count < 2 ? [0] : pair ? [0, 1] : [-1, 0, 1];
  return [...shown, ...(count < 2 ? [] : left)]
    .sort((a, b) => a - b)
    .map((offset) => ({ offset, index: loop ? (at + offset + 2 * count) % count : at + offset }))
    .filter(({ index }) => index >= 0 && index < count);
}

export const turnShown = (spot: StripSpot, rested: StripSpot | null): Turn => (spot === rested ? 0 : spot.by);

export const isBeside = ({ offset }: StripTile, count: number, loop: boolean) => offset === 1 || (offset === -1 && !(loop && count === 2));
