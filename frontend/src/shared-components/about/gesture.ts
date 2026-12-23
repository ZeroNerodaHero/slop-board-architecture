export const STRAY_TAP = 600;
export const AFTER_DRAG = 400;

export function tapOpens(at: number, draggedAt: number, strayAt: number, scaled: boolean): boolean {
  if (scaled && at - strayAt < STRAY_TAP) return false;
  return at - draggedAt >= AFTER_DRAG;
}

export function whileHeld(pointer: number, stop: () => void): () => void {
  const wide = window.innerWidth;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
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
  window.addEventListener('dragstart', onDrag, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', stop);
  window.addEventListener('resize', onSize);
  document.addEventListener('visibilitychange', onHide);
  return () => {
    window.removeEventListener('dragstart', onDrag, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('blur', stop);
    window.removeEventListener('resize', onSize);
    document.removeEventListener('visibilitychange', onHide);
  };
}
