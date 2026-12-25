import { LINES, SIZES } from './drawing-cost.ts';

const DEEP = ':scope [data-size] [data-size] [data-size] [data-size]';
const BOXES_MOST = 3;
export const BOXED_MOST = 100;
const CEILING = 8;
const LINE = 1.625;

export function deepSizes(html: string): boolean {
  const open: number[] = [];
  let deep = 0;
  for (const [tag] of html.matchAll(/<\/?span[^>]*>/g)) {
    if (tag[1] === '/') deep -= open.pop() ?? 0;
    else {
      const sized = tag.includes('data-size=') ? 1 : 0;
      open.push(sized);
      deep += sized;
      if (deep > BOXES_MOST) return true;
    }
  }
  return false;
}

interface Open {
  sized: boolean;
  words: boolean;
  run: boolean;
}

export type Way = 'words' | 'runs' | 'lines';

export function wayOf(html: string): Way {
  const open: Open[] = [];
  let marks = 0;
  let words = 0;
  let runs = 0;
  for (const [part, end, name] of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>|[^<]+/g)) {
    if (end === '/') {
      if (open.pop()?.sized) marks -= 1;
      continue;
    }
    const top = marks > BOXES_MOST ? open.at(-1) : undefined;
    const loose = !name || name === 'br' || name === 'wbr';
    const sized = name === 'span' && part.includes('data-size=');
    if (top?.sized) {
      if (loose && !top.words) words += 1;
      if (!sized && !top.run) runs += 1;
      top.words = loose;
      top.run = !sized;
    }
    if (loose) continue;
    open.push({ sized, words: false, run: false });
    if (sized) marks += 1;
  }
  if (words <= BOXED_MOST) return 'words';
  return runs <= BOXED_MOST ? 'runs' : 'lines';
}

const loose = (node: Node) => node.nodeType === Node.TEXT_NODE || node.nodeName === 'WBR' || node.nodeName === 'BR';

const sizeOf = (node: Node): number | undefined => (node.nodeName === 'SPAN' ? SIZES[(node as Element).getAttribute('data-size') ?? ''] : undefined);

const unsized = (node: Node) => sizeOf(node) === undefined;

function box(root: Element, joins: (node: Node) => boolean): void {
  for (const mark of root.querySelectorAll(DEEP))
    for (let node = mark.firstChild; node; node = node.nextSibling) {
      if (!joins(node)) continue;
      const span = root.ownerDocument.createElement('span');
      node.before(span);
      while (span.nextSibling && joins(span.nextSibling)) span.append(span.nextSibling);
      node = span;
    }
}

function raise(root: Node, line: HTMLElement | null, size: number): number {
  let most = size;
  for (let node = root.firstChild; node; node = node.nextSibling) {
    if (loose(node)) continue;
    const own = node.nodeName.toLowerCase() in LINES;
    const inner = raise(node, own ? (node as HTMLElement) : line, own ? 1 : size * (sizeOf(node) ?? 1));
    if (!own) most = Math.max(most, inner);
  }
  if (root === line && most > 1) line.style.lineHeight = `calc(min(${most}em, ${CEILING}rem) * ${LINE})`;
  return most;
}

export function boxWords(root: Element, way: Way): void {
  if (way === 'lines') raise(root, null, 1);
  else box(root, way === 'words' ? loose : unsized);
}
