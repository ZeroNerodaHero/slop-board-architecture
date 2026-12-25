import { shouldIgnore } from '../../infra/save-shortcut.ts';

export const STRAY_TAP = 600;
export const AFTER_DRAG = 400;
const HELD = { capture: true };

export function tapOpens(at: number, draggedAt: number, strayAt: number, scaled: boolean): boolean {
  if (scaled && at - strayAt < STRAY_TAP) return false;
  return at - draggedAt >= AFTER_DRAG;
}

export function whileHeld(pointer: number, stop: () => void): () => void {
  const wide = window.innerWidth;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || shouldIgnore(e)) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerId === pointer) return;
    if (e.target instanceof Element && e.target.closest('#about-canvas')) e.stopPropagation();
    stop();
  };
  const onSize = () => {
    if (window.innerWidth !== wide) stop();
  };
  const onHide = () => {
    if (document.visibilityState === 'hidden') stop();
  };
  const onDrag = (e: Event) => e.preventDefault();
  window.addEventListener('dragstart', onDrag, HELD);
  window.addEventListener('keydown', onKey, HELD);
  window.addEventListener('pointerdown', onDown, HELD);
  window.addEventListener('blur', stop);
  window.addEventListener('resize', onSize);
  document.addEventListener('visibilitychange', onHide);
  return () => {
    window.removeEventListener('dragstart', onDrag, HELD);
    window.removeEventListener('keydown', onKey, HELD);
    window.removeEventListener('pointerdown', onDown, HELD);
    window.removeEventListener('blur', stop);
    window.removeEventListener('resize', onSize);
    document.removeEventListener('visibilitychange', onHide);
  };
}
