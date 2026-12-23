import { useLayoutEffect, useState } from 'react';

const FRAMES_AFTER = 3;

export function useBarShift() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const { style } = document.body;
    const page = document.getElementById('root');
    const line = document.createElement('div');
    line.style.cssText = 'position:fixed;inset:0 0 auto;height:0;pointer-events:none';
    let bar = 0;
    let frame = 0;
    let left = 0;
    const locked = () => getComputedStyle(root).overflowY === 'hidden';
    const keepWidth = () => {
      const now = window.innerWidth - root.clientWidth;
      if (!locked() && (now > 0 || frame === 0)) bar = now;
      style.maxWidth = bar > 0 ? `${root.getBoundingClientRect().width - bar + now}px` : '';
    };
    const keepHeight = () => {
      const on = locked();
      left = on ? FRAMES_AFTER : left - 1;
      if (on && page) style.minHeight = `${page.getBoundingClientRect().height}px`;
      if (left > 0) {
        frame = requestAnimationFrame(keepHeight);
        return;
      }
      frame = 0;
      style.minHeight = '';
      keepWidth();
    };
    const onDialog = () => {
      if (frame === 0 && bar > 0 && locked()) keepHeight();
    };
    document.body.appendChild(line);
    keepWidth();
    const sizes = new ResizeObserver(keepWidth);
    sizes.observe(line);
    const dialogs = new MutationObserver(onDialog);
    dialogs.observe(document, { subtree: true, attributeFilter: ['open'] });
    window.addEventListener('resize', keepWidth);
    return () => {
      sizes.disconnect();
      dialogs.disconnect();
      window.removeEventListener('resize', keepWidth);
      cancelAnimationFrame(frame);
      document.body.removeChild(line);
      style.maxWidth = '';
      style.minHeight = '';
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
