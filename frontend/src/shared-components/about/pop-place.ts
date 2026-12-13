export const POP_GAP = 6;
export const POP_EDGE = 8;

export interface PopRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

export function popAt(anchor: PopRect, w: number, h: number, view: PopRect): { left: number; top: number; above: boolean } {
  const under = view.bottom - POP_EDGE - POP_GAP - anchor.bottom;
  const over = anchor.top - POP_GAP - POP_EDGE - view.top;
  const above = h > under && over > under;
  const top = above ? anchor.top - POP_GAP - h : anchor.bottom + POP_GAP;
  const left = (anchor.left + anchor.right) / 2 - w / 2;
  return {
    left: clamp(left, view.left + POP_EDGE, view.right - POP_EDGE - w),
    top: clamp(top, view.top + POP_EDGE, view.bottom - POP_EDGE - h),
    above
  };
}
