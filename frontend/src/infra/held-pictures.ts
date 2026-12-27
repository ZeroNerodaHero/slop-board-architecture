import { isKnownStill, isStillBackground } from './moving-pictures.ts';
import { type Hold, holdFrame, isPicture, sourceOf, type Undo } from './still-frame.ts';

const OPEN = 'dialog:modal, [data-drawer-open], [data-sheet-open]';
const WINDOWS = `${OPEN}, [data-sheet]`;
const COVERED = 'page-covered';

const knownStill = (el: HTMLElement) => (isPicture(el) ? isKnownStill(el.currentSrc) : isStillBackground(sourceOf(el)));

export function holdPictures(doc: Document = document, holds: Hold | null = holdFrame): void {
  if (!holds || typeof IntersectionObserver === 'undefined') return;
  const held = new Map<HTMLElement, { src: string; undo: Undo | null }>();
  let covered = false;
  let top: Element | null = null;
  let windows: Element[] = [];

  const behind = (el: Element) => covered && el.isConnected && (top ? !top.contains(el) : !el.closest(WINDOWS));

  const letGo = (el: HTMLElement) => {
    held.get(el)?.undo?.();
    held.delete(el);
  };

  const hold = async (el: HTMLElement) => {
    const src = sourceOf(el);
    if (!src || !behind(el) || held.has(el)) return;
    const mine = { src, undo: null as Undo | null };
    held.set(el, mine);
    const undo = await holds(el, src, () => held.get(el) === mine && el.isConnected).catch(() => null);
    if (held.get(el) === mine) mine.undo = undo;
    else undo?.();
  };

  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      watch.unobserve(target);
      if (target.isConnected) void hold(target as HTMLElement);
      else watch.observe(target);
    }
  });

  const watchAll = () => {
    for (const el of [...doc.images, ...doc.querySelectorAll<HTMLElement>('[style*="url("]')]) if (behind(el) && !held.has(el) && !knownStill(el)) watch.observe(el);
  };

  const look = () => {
    for (const el of held.keys()) {
      if (el.isConnected) continue;
      letGo(el);
      watch.observe(el);
    }
    const open = [...doc.querySelectorAll(OPEN)];
    if (open.length === windows.length && open.every((one, i) => one === windows[i])) return;
    windows = open;
    top = doc.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('dialog:modal') ?? null;
    for (const el of held.keys()) if (!behind(el)) letGo(el);
    watchAll();
  };
  const changes = new MutationObserver(look);

  const arrived = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLImageElement) || !behind(el) || held.get(el)?.src === el.currentSrc) return;
    letGo(el);
    if (!isKnownStill(el.currentSrc)) watch.observe(el);
  };

  const resized = () => {
    for (const el of held.keys()) if (el.style.width) letGo(el);
    watchAll();
  };

  const cover = () => {
    if (covered) return;
    covered = true;
    look();
    changes.observe(doc, { subtree: true, childList: true, attributeFilter: ['open', 'data-drawer-open', 'data-sheet-open'] });
    doc.addEventListener('load', arrived, true);
    addEventListener('resize', resized);
  };

  const uncover = () => {
    covered = false;
    top = null;
    windows = [];
    changes.disconnect();
    watch.disconnect();
    doc.removeEventListener('load', arrived, true);
    removeEventListener('resize', resized);
    for (const el of held.keys()) letGo(el);
  };

  doc.addEventListener('animationstart', (e) => {
    if (e.animationName === COVERED) cover();
  });
  doc.addEventListener('animationcancel', (e) => {
    if (e.animationName === COVERED) uncover();
  });
}
