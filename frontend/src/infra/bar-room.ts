const COARSE = '(pointer: coarse)';

export function installBarRoom() {
  const root = document.documentElement;
  const touch = window.matchMedia(COARSE);
  let room = 0;
  let kept = '';
  const locked = () => getComputedStyle(root).overflowY === 'hidden';
  const keep = (width: number) => {
    const next = room > 0 ? `${width}px` : '';
    if (next === kept) return;
    kept = next;
    if (next) root.style.setProperty('--page-width', next);
    else root.style.removeProperty('--page-width');
  };
  const measure = () => {
    if (locked()) return;
    room = touch.matches ? 0 : window.innerWidth - root.clientWidth;
    keep(root.getBoundingClientRect().width);
  };
  measure();
  new ResizeObserver(measure).observe(root);
  window.addEventListener('resize', () => (locked() ? keep(window.innerWidth - room) : measure()));
}
