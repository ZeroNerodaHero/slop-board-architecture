import { SIZES } from './drawing-cost.ts';

const DEPTH = 3;
const BASES = '[data-size],p,div,li,h2,h3,blockquote';
const INNER = '[data-inner]';
const STYLED = ['span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'a'].map((tag) => `${tag}[style]`).join();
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

function typedSizes(root: HTMLElement, marks: boolean): Named[] {
  const els = [...root.querySelectorAll<HTMLElement>(marks ? STYLED : 'span[style]')].filter((el) => !el.dataset.size && el.style.fontSize && el.textContent);
  if (!els.length) return [];
  const cap = 8 * pxOf(document.documentElement);
  const known = new Map<Element, number>();
  const px = (el: Element) => {
    const size = known.get(el) ?? pxOf(el);
    known.set(el, size);
    return size;
  };
  const found = new Map<Element, Named>();
  const named: Named[] = [];
  for (const el of els) {
    let base = el.parentElement ?? root;
    while (base !== root && !found.has(base) && !base.matches(BASES)) base = base.parentElement ?? root;
    const sizes = sizesBetween(px(base), px(el), cap);
    const one = { el, base, sizes: sizes ?? [] };
    found.set(el, one);
    if (el.matches('span') || !sizes || sizes.length) named.push(one);
  }
  return named;
}

function dropStyle(el: HTMLElement) {
  el.style.removeProperty('font-size');
  if (!el.getAttribute('style')) el.removeAttribute('style');
}

function dropFont({ el, base }: Named) {
  for (const font of base.querySelectorAll('font[size]')) if (font.contains(el)) font.removeAttribute('size');
  dropStyle(el);
}

function wrapIn(el: HTMLElement, sizes: string[]) {
  const named = el.matches('span') ? 1 : 0;
  if (named) el.dataset.size = sizes[0];
  let last = el;
  for (const size of sizes.slice(named)) {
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

export function nameSizes(root: HTMLElement, spansLeft: () => number, fits: () => boolean, marks: boolean): boolean {
  const typed = typedSizes(root, marks);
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
  for (const el of root.querySelectorAll<HTMLElement>(STYLED)) if (el.style.fontSize && !el.dataset.size && el.firstElementChild?.matches(INNER)) dropStyle(el);
  return filled;
}
