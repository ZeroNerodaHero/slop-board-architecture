import { type RefObject, useEffect, useState } from 'react';

export function useUnseen(ref: RefObject<Element | null>, on: boolean): boolean {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((seen) => setOff(!seen.at(-1)?.isIntersecting));
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, on]);
  return on && off;
}
