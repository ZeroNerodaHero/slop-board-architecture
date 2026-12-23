import { noteScrollUp, watchesScroll } from '@/infra/keyboard';

const SLACK = 1;
const FRAMES = 6;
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
  return low < from ? low - from : high - to;
}

function offBy(el: Element, box: Element): { top: number; left: number } | null {
  const r = el.getBoundingClientRect();
  const edges = edgesOf(box);
  const top = shift(r.top, r.bottom, edges.top, edges.bottom);
  const left = shift(r.left, r.right, edges.left, edges.right);
  return top || left ? { top, left } : null;
}

function restsAtEnd(box: Element): boolean {
  return watchesScroll(box) && box.scrollHeight - box.scrollTop - box.clientHeight <= SLACK;
}

function bringBack(el: Element, boxes: Element[]) {
  for (const box of boxes) {
    const by = offBy(el, box);
    if (!by) continue;
    const rests = restsAtEnd(box);
    if (!rests) noteScrollUp(box);
    const top = rests ? Math.max(0, by.top) : by.top;
    if (!top && !by.left) continue;
    box.scrollTo({ top: box.scrollTop + top, left: box.scrollLeft + by.left, behavior: 'instant' });
  }
}

export function focusBack(el: HTMLElement | null) {
  if (!el) return;
  el.focus({ preventScroll: true });
  const boxes = boxesAround(el);
  if (!boxes.some((box) => offBy(el, box))) return;
  const look = (left: number) => {
    if (document.activeElement !== el) return;
    bringBack(el, boxes);
    if (left > 0) requestAnimationFrame(() => look(left - 1));
  };
  look(FRAMES);
}
