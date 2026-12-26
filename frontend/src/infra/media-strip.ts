export const GAP = 3;
const RING = 5;
const NARROW = 21;
const MOST = 21;
const SIDE = 0.786;

export interface StripRow {
  slots: number;
  wide: number;
  tall: number;
  big: number;
  frame: number;
}

const widthOf = (slots: number, wide: number, big: number) => (slots - 1) * (wide + GAP) + big + 2 * RING;

export function placesIn(room: number, big: number): number {
  let places = 1;
  while (places + 2 <= MOST && widthOf(places + 2, NARROW, big) <= room) places += 2;
  return places;
}

export function stripRow(room: number, big: number, slots: number, crowded: boolean): StripRow {
  const places = placesIn(room, big);
  const used = Math.max(1, Math.min(places, slots));
  const tall = Math.round(big * SIDE);
  const sharing = crowded ? places : used;
  const wide = sharing > 1 ? Math.min(tall, Math.floor((room - big - 2 * RING) / (sharing - 1)) - GAP) : tall;
  return { slots: used, wide, tall, big, frame: widthOf(used, wide, big) };
}

export interface StripWindow {
  from: number;
  to: number;
  ring: number;
  lead: number;
}

export function stripWindow(at: number, count: number, loop: boolean, { slots, wide, big, frame }: StripRow): StripWindow {
  const seen = Math.min(slots, count);
  const middle = Math.floor((seen - 1) / 2);
  const ring = loop ? middle : at - Math.max(0, Math.min(at - middle, count - seen));
  return { from: -ring, to: seen - 1 - ring, ring, lead: (frame - widthOf(seen, wide, big)) / 2 };
}

export function stripLeft(offset: number, { ring, lead }: StripWindow, { wide, big }: StripRow): number {
  return lead + (ring + offset) * (wide + GAP) + (offset > 0 ? big - wide + 2 * RING : offset === 0 ? RING : 0);
}

export interface StripSpot {
  at: number;
  key: string | undefined;
  place: number;
  by: number;
}

export function stripSpot(was: StripSpot, at: number, key: string | undefined, count: number, loop: boolean, turn: number): StripSpot {
  if (was.at === at && was.key === key) return was;
  const pressed = loop && turn !== 0 && (((was.at + turn - at) % count) + count) % count === 0;
  const by = was.key === key || was.at === at ? 0 : pressed ? turn : at - was.at;
  return { at, key, place: was.place + by, by };
}

export interface StripTile {
  offset: number;
  index: number;
  seen: boolean;
}

export function stripTiles(at: number, count: number, loop: boolean, { from, to }: StripWindow, by: number): StripTile[] {
  const spare = !loop || count >= to - from + 3 ? 1 : 0;
  const first = Math.min(from - spare, by > 0 ? from - by : from);
  const last = Math.max(to + spare, by < 0 ? to - by : to);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
    .map((offset) => ({ offset, index: loop ? (((at + offset) % count) + count) % count : at + offset, seen: offset >= from && offset <= to }))
    .filter(({ index }) => index >= 0 && index < count);
}

export const turnShown = (spot: StripSpot, rested: StripSpot | null): number => (spot === rested ? 0 : spot.by);
