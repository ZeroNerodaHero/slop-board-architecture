import { useLayoutEffect, useState } from 'react';

const TOUCH = '(pointer: coarse)';

export function useScreenRoom(el: HTMLElement | null): { room: number; seen: number } {
  const [screen, setScreen] = useState({ room: 0, seen: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const line = document.createElement('div');
    line.style.cssText = 'position:fixed;top:0;left:0;width:calc(50% + var(--banner-h, 0px));height:100vh;height:100lvh;visibility:hidden;pointer-events:none';
    document.body.appendChild(line);
    let wide = 0;
    let tall = 0;
    const check = () => {
      const width = document.documentElement.clientWidth;
      const height = line.getBoundingClientRect().height;
      tall = width === wide && window.matchMedia(TOUCH).matches ? Math.max(tall, height) : height;
      wide = width;
      const top = el.getBoundingClientRect().top - document.body.getBoundingClientRect().top;
      const room = Math.max(0, tall - top);
      setScreen((was) => (Math.abs(was.room - room) < 0.5 ? was : { room, seen: Math.max(0, Math.min(tall, window.innerHeight) - top) }));
    };
    check();
    const sizes = new ResizeObserver(check);
    sizes.observe(line);
    const bars = document.querySelector('main')?.firstElementChild;
    if (bars) sizes.observe(bars);
    return () => {
      sizes.disconnect();
      document.body.removeChild(line);
    };
  }, [el]);
  return screen;
}
