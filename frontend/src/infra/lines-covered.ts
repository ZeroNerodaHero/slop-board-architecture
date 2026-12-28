export type Lines = () => HTMLElement | null;

export type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

export const LOOK_MS = 200;

const STRIP = 0.1;
const HAIR = 1;
const COVERS = 'dialog[open], [role="dialog"], [data-covers]';

export function hides(cover: Box, lines: Box, blocks = false): boolean {
  const beside = Math.max(0, cover.left - lines.left) + Math.max(0, lines.right - cover.right);
  const beyond = Math.max(0, cover.top - lines.top - HAIR) + Math.max(0, lines.bottom - cover.bottom - HAIR);
  return beyond <= (blocks ? (lines.bottom - lines.top) * STRIP : 0) && beside <= (lines.right - lines.left) * STRIP + HAIR;
}

const wraps = (cover: Box, row: Box) =>
  cover.left <= row.left + HAIR && cover.top <= row.top + HAIR && cover.right >= row.right - HAIR && cover.bottom >= row.bottom - HAIR;

function belowPage(el: HTMLElement): boolean {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  return right > left && bottom > top && top >= window.innerHeight - HAIR;
}

function onScreen(el: HTMLElement): { -readonly [side in keyof Box]: number } | null {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  const seen = { left: Math.max(0, left), top: Math.max(0, top), right: Math.min(window.innerWidth, right), bottom: Math.min(window.innerHeight, bottom) };
  return seen.right > seen.left && seen.bottom > seen.top ? seen : null;
}

const lastRow = (lines: HTMLElement): Element | undefined => [...lines.querySelectorAll('[data-id]')].at(-1);

function newestRow(lines: HTMLElement): Box | null {
  const row = lastRow(lines)?.getBoundingClientRect();
  const { top, bottom } = lines.getBoundingClientRect();
  if (!row || row.bottom <= top) return null;
  const up = row.top < bottom ? 0 : row.bottom - bottom;
  return { left: row.left, top: row.top - up, right: row.right, bottom: row.bottom - up };
}

const hidden = (el: Element) => getComputedStyle(el).visibility !== 'visible';

function notDrawn(lines: HTMLElement | null, channel: string): boolean {
  if (lines?.dataset.channel !== channel) return true;
  const row = lastRow(lines);
  return row ? hidden(row) : !lines.querySelector('[data-no-lines]');
}

function layer(el: Element): number {
  let z = 0;
  for (let at: Element | null = el; at; at = at.parentElement) z = Number(getComputedStyle(at).zIndex) || z;
  return z;
}

const blocksPage = (cover: Element) => cover.closest('dialog:modal, [data-notice-room][popover]') !== null;

export function above(cover: Element, lines: Element): boolean {
  if (cover.contains(lines)) return false;
  if (blocksPage(cover)) return true;
  const by = layer(cover) - layer(lines);
  return by > 0 || (by === 0 && (lines.compareDocumentPosition(cover) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
}

export function linesCovered(lines: Lines, channel?: string): boolean {
  const el = lines();
  if (channel !== undefined && notDrawn(el, channel)) return true;
  if (!el) return false;
  if (belowPage(el)) return true;
  const box = onScreen(el);
  if (!box) return false;
  const full = document.fullscreenElement;
  if (hidden(el) || (full && !full.contains(el))) return true;
  const newest = newestRow(el);
  if (newest && newest.top >= window.innerHeight - HAIR) return true;
  let last: Box | null = null;
  if (newest && newest.bottom > box.top) {
    box.bottom = Math.min(box.bottom, newest.bottom);
    last = { left: Math.max(box.left, newest.left), top: Math.max(box.top, newest.top), right: Math.min(box.right, newest.right), bottom: box.bottom };
  }
  return [...document.querySelectorAll(COVERS)].some((cover) => {
    const over = cover.getBoundingClientRect();
    const blocks = blocksPage(cover);
    return (hides(over, box, blocks) || (blocks && last !== null && wraps(over, last))) && !hidden(cover) && above(cover, el);
  });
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
