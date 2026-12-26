import { useLayoutEffect, useState } from 'react';

const FRAMES_AFTER = 3;
const FLIP_MS = 1000;

function onSize(el: Element, run: () => void) {
  let frame = 0;
  const watcher = new ResizeObserver(() => {
    run();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(run);
  });
  watcher.observe(el);
  return () => {
    watcher.disconnect();
    cancelAnimationFrame(frame);
  };
}

function onWindowWidth(run: () => void) {
  const line = document.createElement('div');
  line.style.cssText = 'position:fixed;inset:0 0 auto;height:0;pointer-events:none';
  document.body.appendChild(line);
  const stop = onSize(line, run);
  return () => {
    stop();
    document.body.removeChild(line);
  };
}

export function useBarShift() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const { style } = document.body;
    const page = document.getElementById('root');
    let bar = 0;
    let barred = false;
    let frame = 0;
    let left = 0;
    let held = false;
    let second = 0;
    let went = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const locked = () => getComputedStyle(root).overflowY === 'hidden';
    const free = () => {
      clearTimeout(timer);
      delete root.dataset.barStays;
    };
    const stay = () => {
      root.dataset.barStays = '';
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (root.scrollHeight > root.clientHeight) free();
      }, FLIP_MS);
    };
    const keepWidth = () => {
      const now = window.innerWidth - root.clientWidth;
      if (!locked()) barred = getComputedStyle(root).overflowY === 'scroll';
      if (!locked() && (now > 0 || frame === 0)) {
        if (now === 0 && bar > 0) went = performance.now();
        if (now > 0 && bar === 0 && performance.now() - went < FLIP_MS) stay();
        bar = now;
      }
      style.maxWidth = bar > 0 ? `${root.getBoundingClientRect().width - (locked() ? 0 : bar - now)}px` : '';
    };
    const keepHeight = () => {
      const on = locked();
      left = on ? FRAMES_AFTER : left - 1;
      if (on && page) style.minHeight = `${page.getBoundingClientRect().height}px`;
      frame = 0;
      if (on !== held) {
        held = on;
        if (on) hold();
        else letGo();
      }
      if (on) return;
      if (left > 0) {
        frame = requestAnimationFrame(keepHeight);
        return;
      }
      style.minHeight = '';
      keepWidth();
    };
    const soon = () => {
      if (frame === 0) frame = requestAnimationFrame(keepHeight);
    };
    const parts = new MutationObserver(soon);
    const sizes = new ResizeObserver(() => {
      if (held && page) style.minHeight = `${page.getBoundingClientRect().height}px`;
    });
    const hold = () => {
      parts.observe(document, { subtree: true, childList: true, attributeFilter: ['open', 'data-drawer-open', 'data-sheet-open'] });
      if (page) sizes.observe(page);
    };
    const letGo = () => {
      parts.disconnect();
      sizes.disconnect();
    };
    const onResize = () => {
      free();
      keepWidth();
      went = Number.NEGATIVE_INFINITY;
      cancelAnimationFrame(second);
      second = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
          went = performance.now();
        });
      });
    };
    const onDialog = () => {
      if (!held && frame === 0 && (barred || bar > 0) && locked()) keepHeight();
    };
    keepWidth();
    const stop = onWindowWidth(keepWidth);
    const dialogs = new MutationObserver(onDialog);
    dialogs.observe(document, { subtree: true, attributeFilter: ['open'] });
    window.addEventListener('resize', onResize);
    return () => {
      stop();
      letGo();
      dialogs.disconnect();
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(second);
      free();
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
    const stops = [onSize(el, check), onWindowWidth(check)];
    return () => stops.forEach((stop) => stop());
  }, [el, local]);
  return width;
}
