import { SIZES } from './drawing-cost.ts';

const DEPTH = 3;
const BASES = '[data-size],p,div,li,h2,h3,blockquote';
const INNER = '[data-inner]';
const BIG_FIRST = Object.entries(SIZES).reverse();

export function sizesBetween(from: number, to: number, cap: number): string[] | null {
  let runs: { sizes: string[]; px: number }[] = [{ sizes: [], px: from }];
  for (let depth = 0; depth <= DEPTH; depth += 1) {
    const hit = runs.find(({ px }) => Math.abs(px - to) < to * 0.004);
    if (hit) return hit.sizes;
    runs = runs.flatMap(({ sizes, px }) => BIG_FIRST.map(([size, by]) => ({ sizes: [...sizes, size], px: by > 1 ? Math.min(px * by, cap) : px * by })));
  }
  return null;
}

const pxOf = (el: Element) => parseFloat(getComputedStyle(el).fontSize);

type Named = { el: HTMLElement; base: HTMLElement; sizes: string[] };

function typedSpans(root: HTMLElement): Named[] {
  const els = [...root.querySelectorAll<HTMLElement>('span[style]')].filter((el) => !el.dataset.size && el.style.fontSize && el.textContent);
  if (!els.length) return [];
  const cap = 8 * pxOf(document.documentElement);
  const known = new Map<Element, number>();
  const px = (el: Element) => {
    const size = known.get(el) ?? pxOf(el);
    known.set(el, size);
    return size;
  };
  const found = new Map<Element, Named>();
  for (const el of els) {
    let base = el.parentElement ?? root;
    while (base !== root && !found.has(base) && !base.matches(BASES)) base = base.parentElement ?? root;
    found.set(el, { el, base, sizes: sizesBetween(px(base), px(el), cap) ?? [] });
  }
  return [...found.values()];
}

function dropFont({ el, base }: Named) {
  for (const font of base.querySelectorAll('font[size]')) if (font.contains(el)) font.removeAttribute('size');
  el.style.removeProperty('font-size');
  if (!el.getAttribute('style')) el.removeAttribute('style');
}

function wrapIn(el: HTMLElement, [outer = '', ...inner]: string[]) {
  el.dataset.size = outer;
  let last = el;
  for (const size of inner) {
    const span = document.createElement('span');
    span.dataset.size = size;
    span.dataset.inner = '';
    span.append(...last.childNodes);
    last.append(span);
    last = span;
  }
}

function unwrap(el: HTMLElement) {
  let last: Element = el;
  while (last.firstElementChild?.matches(INNER)) last = last.firstElementChild;
  if (last !== el) el.replaceChildren(...last.childNodes);
  delete el.dataset.size;
}

export function nameSizes(root: HTMLElement, spansLeft: () => number, fits: () => boolean): boolean {
  const typed = typedSpans(root);
  if (!typed.length) return false;
  let left = spansLeft();
  const named: HTMLElement[] = [];
  for (const one of typed) {
    dropFont(one);
    if (!one.sizes.length || one.sizes.length > left) continue;
    left -= one.sizes.length;
    wrapIn(one.el, one.sizes);
    named.push(one.el);
  }
  if (named.length && !fits()) named.forEach(unwrap);
  return true;
}

export function refillSizes(root: HTMLElement): boolean {
  let filled = false;
  for (const deep of root.querySelectorAll(INNER)) {
    if (deep.firstChild) continue;
    let top = deep;
    while (top.matches(INNER) && top.parentElement?.childNodes.length === 1) top = top.parentElement;
    if (!top.matches(INNER)) continue;
    deep.append(...[...(top.parentElement?.childNodes ?? [])].filter((node) => node !== top));
    filled = true;
  }
  return filled;
}
