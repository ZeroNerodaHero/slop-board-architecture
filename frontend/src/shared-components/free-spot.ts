import { TIP_EDGE, TIP_GAP } from './Tooltip';

const CONTROLS = 'button, a[href], input, textarea, select, img, video, [role=slider], [role=button], [role=switch]';
const PROSE = 'p, li, blockquote, pre';
const STEP = 4;
const LOOKS = [
  { reach: 120, prose: true },
  { reach: 400, prose: false }
];

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });

function takenAround(control: Element, own: Element | null, prose: boolean): Rect[] {
  const root = control.closest('[role=dialog]') ?? document.body;
  const taken: Rect[] = [];
  for (const el of root.querySelectorAll(CONTROLS)) {
    if (!el.contains(control) && el !== own && (prose || !el.matches('img, video')) && seen(el)) taken.push(el.getBoundingClientRect());
  }
  const range = document.createRange();
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const el = text.parentElement;
    if (!el || !text.nodeValue?.trim() || el.closest('[role=tooltip]') || (!prose && el.closest(PROSE)) || !seen(el)) continue;
    range.selectNodeContents(text);
    taken.push(...range.getClientRects());
  }
  return taken;
}

export function freeSpot(control: Element, w: number, h: number): [number, number] | null {
  const from = control.getBoundingClientRect();
  const own = control.parentElement?.closest('[data-tip-row]')?.querySelector('[role=slider]') ?? null;
  const lastX = document.documentElement.clientWidth - w - TIP_EDGE;
  const lastY = document.documentElement.clientHeight - h - TIP_EDGE;
  for (const { reach, prose } of LOOKS) {
    const minX = Math.max(TIP_EDGE, from.left - w - reach);
    const maxX = Math.min(lastX, from.right + reach);
    const minY = Math.max(TIP_EDGE, from.top - h - reach);
    const maxY = Math.min(lastY, from.bottom + reach);
    const taken = takenAround(control, own, prose).filter((r) => r.right > minX && r.left < maxX + w && r.bottom > minY && r.top < maxY + h);
    let best: [number, number] | null = null;
    let least = Infinity;
    for (let y = minY; y <= maxY; y += STEP) {
      for (let x = minX; x <= maxX; x += STEP) {
        const gap = Math.hypot(Math.max(0, x - from.right, from.left - x - w), Math.max(0, y - from.bottom, from.top - y - h));
        const cost = Math.abs(gap - TIP_GAP) + Math.abs(x + w / 2 - (from.left + from.right) / 2) / 8;
        if (gap < STEP || cost >= least || taken.some((r) => r.left < x + w + 1 && r.right > x - 1 && r.top < y + h + 1 && r.bottom > y - 1)) continue;
        least = cost;
        best = [x, y];
      }
    }
    if (best) return best;
  }
  return null;
}
