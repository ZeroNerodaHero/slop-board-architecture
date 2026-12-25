export type Lines = () => HTMLElement | null;

export type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

export const LOOK_MS = 200;

const STRIP = 0.1;
const HAIR = 1;
const COVERS = 'dialog[open], [role="dialog"], [data-covers]';

export function hides(cover: Box, lines: Box): boolean {
  const beside = Math.max(0, cover.left - lines.left) + Math.max(0, lines.right - cover.right);
  return cover.top <= lines.top + HAIR && cover.bottom >= lines.bottom - HAIR && beside <= (lines.right - lines.left) * STRIP + HAIR;
}

function onScreen(el: HTMLElement): Box | null {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  const seen = { left: Math.max(0, left), top: Math.max(0, top), right: Math.min(window.innerWidth, right), bottom: Math.min(window.innerHeight, bottom) };
  return seen.right > seen.left && seen.bottom > seen.top ? seen : null;
}

const hidden = (el: Element) => getComputedStyle(el).visibility !== 'visible';

function layer(el: Element): number {
  let z = 0;
  for (let at: Element | null = el; at; at = at.parentElement) z = Number(getComputedStyle(at).zIndex) || z;
  return z;
}

function above(cover: Element, lines: Element): boolean {
  if (cover.contains(lines)) return false;
  if (cover.closest('dialog:modal')) return true;
  const by = layer(cover) - layer(lines);
  return by > 0 || (by === 0 && (lines.compareDocumentPosition(cover) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
}

export function linesCovered(lines: Lines): boolean {
  const el = lines();
  const box = el && onScreen(el);
  if (!box) return false;
  const full = document.fullscreenElement;
  if (hidden(el) || (full && !full.contains(el))) return true;
  return [...document.querySelectorAll(COVERS)].some((cover) => hides(cover.getBoundingClientRect(), box) && !hidden(cover) && above(cover, el));
}

export function lookAgain(look: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return () => {
    timer ??= setTimeout(() => {
      timer = null;
      look();
    }, LOOK_MS);
  };
}
