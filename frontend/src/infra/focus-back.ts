import { followsEnd, noteScrollUp } from '@/infra/keyboard';

const SLACK = 0.5;
const FRAMES = 6;
const TRIES = 4;
const STEP = 24;
const NUDGE = 5;
const ACROSS = [0.2, 0.5, 0.8];
const SCROLLS = /auto|scroll/;

interface Edges {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

function boxesAround(el: Element): Element[] {
  const boxes: Element[] = [];
  for (let at: Element | null = el; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    const { overflowX, overflowY, position } = getComputedStyle(at);
    if (at !== el && SCROLLS.test(`${overflowX} ${overflowY}`)) boxes.push(at);
    if (position === 'fixed') return boxes;
  }
  return [...boxes, document.documentElement];
}

function edgesOf(box: Element): Edges {
  if (box === document.documentElement) return { top: 0, left: 0, bottom: box.clientHeight, right: box.clientWidth };
  const r = box.getBoundingClientRect();
  const top = r.top + box.clientTop;
  const left = r.left + box.clientLeft;
  return { top, left, bottom: top + box.clientHeight, right: left + box.clientWidth };
}

function shift(low: number, high: number, from: number, to: number): number {
  if (low >= from - SLACK && high <= to + SLACK) return 0;
  if (high <= from || low >= to) return (low + high - from - to) / 2;
  return low < from ? Math.floor(low - from) : Math.ceil(high - to);
}

function barAt(el: Element, boxes: Element[], x: number, y: number): { bar: Element; box: Element | undefined } | null {
  const hit = document.elementsFromPoint(x, y).find((one) => !one.closest('[role=menu], [role=tooltip], [data-reach]'));
  if (!hit || el.contains(hit)) return null;
  let bar: Element | null = null;
  let sticks = false;
  for (let at: Element | null = hit; at && !at.contains(el); at = at.parentElement) {
    const { position } = getComputedStyle(at);
    if (position === 'fixed') return null;
    if (position !== 'sticky' && position !== 'absolute') continue;
    bar = at;
    sticks = position === 'sticky';
  }
  if (!bar) return null;
  const over = bar;
  const holds = boxes.findIndex((box) => box.contains(over));
  return { bar, box: sticks ? boxes[holds] : boxes[(holds < 0 ? boxes.length : holds) - 1] };
}

function barOver(el: Element, box: Element, boxes: Element[]): DOMRect | null {
  const r = el.getBoundingClientRect();
  for (const y of [r.top + 1, (r.top + r.bottom) / 2, r.bottom - 1])
    for (const across of ACROSS) {
      const found = barAt(el, boxes, r.left + r.width * across, y);
      if (found?.box !== box) continue;
      const bar = found.bar.getBoundingClientRect();
      if (bar.height < box.clientHeight / 2) return bar;
    }
  return null;
}

function clearOf(r: DOMRect, bar: DOMRect, edges: Edges): number {
  const below = edges.top + edges.bottom < bar.top + bar.bottom;
  const by = Math.ceil(below ? r.bottom - bar.top : bar.bottom - r.top);
  return (below ? 1 : -1) * (by > 0 ? by : NUDGE);
}

function offBy(el: Element, box: Element, boxes: Element[]): { top: number; left: number } | null {
  const r = el.getBoundingClientRect();
  const edges = edgesOf(box);
  const left = shift(r.left, r.right, edges.left, edges.right);
  const out = shift(r.top, r.bottom, edges.top, edges.bottom);
  const bar = barOver(el, box, boxes);
  const pad = box === document.documentElement ? parseFloat(getComputedStyle(box).scrollPaddingTop) || 0 : 0;
  const top = out || bar ? shift(r.top, r.bottom, edges.top + pad, edges.bottom) || (bar ? clearOf(r, bar, edges) : 0) : 0;
  return top || left ? { top, left } : null;
}

function restNearby(el: Element, box: Element, boxes: Element[]) {
  const by = offBy(el, box, boxes);
  if (!by?.top) return;
  const from = box.scrollTop;
  for (let away = STEP; away <= box.clientHeight; away += STEP) {
    box.scrollTo({ top: from + Math.sign(by.top) * away, behavior: 'instant' });
    if (!offBy(el, box, boxes)) return;
  }
  box.scrollTo({ top: from, behavior: 'instant' });
}

function bringBack(el: Element, boxes: Element[], follow: Set<Element>) {
  for (const box of boxes) {
    for (let left = TRIES; left > 0; left -= 1) {
      const by = offBy(el, box, boxes);
      if (!by) break;
      const follows = follow.has(box);
      if (!follows) noteScrollUp(box);
      const top = follows ? Math.max(0, by.top) : by.top;
      if (top || by.left) box.scrollTo({ top: box.scrollTop + top, left: box.scrollLeft + by.left, behavior: 'instant' });
      if (top !== by.top) return;
      if (box === document.documentElement && getComputedStyle(box).scrollSnapType !== 'none') {
        restNearby(el, box, boxes);
        break;
      }
    }
  }
}

export function focusFromNowhere(el: HTMLElement | null, how: FocusOptions = { preventScroll: true }) {
  const at = document.activeElement;
  if (el && (!at || at.contains(el))) el.focus(how);
}

export function focusBack(el: HTMLElement | null) {
  if (!el) return;
  el.focus({ preventScroll: true });
  const boxes = boxesAround(el);
  if (!boxes.some((box) => offBy(el, box, boxes))) return;
  const follow = new Set<Element>();
  const look = (left: number) => {
    if (document.activeElement !== el) return;
    for (const box of boxes) if (followsEnd(box)) follow.add(box);
    bringBack(el, boxes, follow);
    if (left > 0) requestAnimationFrame(() => look(left - 1));
  };
  look(FRAMES);
}
