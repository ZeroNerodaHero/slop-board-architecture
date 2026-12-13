export const ROW_H = 52;
const ROW_GAP = 6;
const PART_HEAD = 64;
const PART_FOOT = 24;
const TOP_MIN = 520;
const TOP_MAX = 1200;

export function fitRows(viewport: number, banner: number): { rows: number; height: number } {
  const top = Math.min(TOP_MAX, Math.max(TOP_MIN, viewport - banner));
  const list = top - PART_HEAD - PART_FOOT;
  const rows = Math.max(1, Math.floor((list + ROW_GAP) / (ROW_H + ROW_GAP)));
  return { rows, height: PART_HEAD + PART_FOOT + rows * (ROW_H + ROW_GAP) - ROW_GAP };
}
