const COARSE = '(pointer: coarse)';

export function installBarRoom() {
  const root = document.documentElement;
  const touch = window.matchMedia(COARSE);
  let kept = 0;
  const measure = () => {
    if (getComputedStyle(root).overflowY === 'hidden') return;
    const room = touch.matches ? 0 : Math.max(0, window.innerWidth - root.clientWidth);
    if (room === kept) return;
    kept = room;
    root.style.setProperty('--bar-room', `${room}px`);
  };
  measure();
  new ResizeObserver(measure).observe(root);
  window.addEventListener('resize', measure);
}
