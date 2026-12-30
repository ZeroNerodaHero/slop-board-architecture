const SIDE_REM = 0.75;
const ABOVE_PX = 8;
const TALL_PX = 44;

export type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

export function stripArea(words: Box, rem: number): Box {
  const top = words.top - ABOVE_PX;
  return { left: words.left - SIDE_REM * rem, right: words.right + SIDE_REM * rem, top, bottom: top + Math.max(TALL_PX, (TALL_PX / 16) * rem) };
}

export function inStripArea(strip: Element | null, x: number, y: number): boolean {
  if (!strip) return false;
  const area = stripArea(strip.getBoundingClientRect(), parseFloat(getComputedStyle(document.documentElement).fontSize));
  return x >= area.left && x < area.right && y >= area.top && y < area.bottom;
}
