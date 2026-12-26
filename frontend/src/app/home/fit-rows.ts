const ROW_H = 56;
const ROW_H_TIGHT = 44;
export const ROW_GAP = 6;

export const TIGHT_BELOW = 320;

export function rowHeight(tight: boolean): number {
  return tight ? ROW_H_TIGHT : ROW_H;
}

export function fitRows(height: number, tight: boolean): number {
  return Math.max(1, Math.floor((height + ROW_GAP) / (rowHeight(tight) + ROW_GAP)));
}
