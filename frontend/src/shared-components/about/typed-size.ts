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

function wrapIn(el: HTMLElement, sizes: string[]): HTMLElement[] {
  const spans: HTMLElement[] = [];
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
    spans.push(span);
  }
  return spans;
}

function unwrap(el: HTMLElement) {
  let last: Element = el;
  while (last.firstElementChild?.matches(INNER)) last = last.firstElementChild;
  if (last !== el) el.replaceChildren(...last.childNodes);
  delete el.dataset.size;
}

type Wrap = { el: HTMLElement; px: string; spans: HTMLElement[] };

const PASTES_KEPT = 50;

const shapeOf = (root: HTMLElement) => Array.from(root.querySelectorAll('*'), (el) => `${el.tagName}${el.childElementCount}`).join(' ');

function takeOff({ el, px, spans }: Wrap) {
  const [first] = spans;
  if (!first || first.parentNode !== el) return;
  first.replaceWith(...(spans.at(-1)?.childNodes ?? []));
  el.style.fontSize = px;
}

function putOn({ el, spans }: Wrap) {
  const [first] = spans;
  if (!first) return;
  if (first.parentNode !== el) {
    spans.at(-1)?.replaceChildren(...el.childNodes);
    el.append(first);
  }
  dropStyle(el);
}

export function pastedSizes() {
  let pastes: { shape: string; wraps: Wrap[] }[] = [];
  let off: Wrap[] = [];
  let on: Wrap[] = [];
  return {
    note(root: HTMLElement, wraps: Wrap[]) {
      pastes = [...pastes.slice(1 - PASTES_KEPT), { shape: shapeOf(root), wraps }];
    },
    takeOff(root: HTMLElement): boolean {
      const shape = pastes.length ? shapeOf(root) : '';
      const paste = pastes.findLast((one) => one.shape === shape && one.wraps.every(({ el }) => root.contains(el)));
      off = paste?.wraps ?? [];
      off.forEach(takeOff);
      return paste !== undefined;
    },
    takeRest(root: HTMLElement, back: boolean) {
      (back ? off : on).filter(({ el }) => root.contains(el)).forEach(takeOff);
    },
    putOn(root: HTMLElement): boolean {
      on = pastes.flatMap(({ wraps }) => wraps).filter(({ el }) => el.style.fontSize && root.contains(el));
      on.forEach(putOn);
      return on.length > 0;
    },
    forget() {
      pastes = [];
      off = [];
      on = [];
    }
  };
}

export function nameSizes(root: HTMLElement, spansLeft: () => number, fits: () => boolean, pastes?: ReturnType<typeof pastedSizes>): boolean {
  const typed = typedSizes(root, pastes !== undefined);
  if (!typed.length) return false;
  let left = spansLeft();
  const named: HTMLElement[] = [];
  const wraps: Wrap[] = [];
  for (const one of typed) {
    const px = one.el.style.fontSize;
    dropFont(one);
    if (!one.sizes.length || one.sizes.length > left) continue;
    left -= one.sizes.length;
    const spans = wrapIn(one.el, one.sizes);
    if (spans.length) wraps.push({ el: one.el, px, spans });
    named.push(one.el);
  }
  if (named.length && !fits()) named.forEach(unwrap);
  else if (wraps.length) pastes?.note(root, wraps);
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
