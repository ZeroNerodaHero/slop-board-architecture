import { useLayoutEffect, useState } from 'react';

export function useBarShift() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    let inside = root.clientWidth;
    let outside = window.innerWidth;
    let top = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (root.clientWidth === inside) top = window.scrollY;
    };
    const watcher = new ResizeObserver(() => {
      const shifted = root.clientWidth !== inside && window.innerWidth === outside;
      inside = root.clientWidth;
      outside = window.innerWidth;
      if (!shifted) return;
      const place = top;
      const put = () => {
        if (Math.abs(window.scrollY - place) >= 1) window.scrollTo({ top: place, behavior: 'instant' });
      };
      put();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(put);
    });
    watcher.observe(root);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      watcher.disconnect();
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
}

export function useSteadyWidth(el: HTMLElement | null, local = false): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const root = document.documentElement;
    let inside = Number.POSITIVE_INFINITY;
    let outside = window.innerWidth;
    const check = () => {
      const barGone = window.innerWidth === outside && root.clientWidth > inside && getComputedStyle(root).overflowY === 'hidden';
      if (barGone) return;
      inside = root.clientWidth;
      outside = window.innerWidth;
      setWidth(local ? el.clientWidth : el.getBoundingClientRect().width);
    };
    check();
    const watcher = new ResizeObserver(check);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [el, local]);
  return width;
}
