const NEAR = '100px';

const endlessOn = (el: Element): Animation[] => el.getAnimations().filter((one) => one.effect?.getComputedTiming().iterations === Infinity);

export function restUnseen(doc: Document = document): void {
  if (typeof IntersectionObserver === 'undefined') return;
  const started = new WeakMap<Animation, CSSNumberish>();

  const rest = (el: HTMLElement | SVGElement) => {
    const all = endlessOn(el);
    for (const one of all) if (one.playState === 'running' && one.startTime !== null) started.set(one, one.startTime);
    if (all.length > 0) el.style.animationPlayState = 'paused';
    else watch.unobserve(el);
  };

  const wake = (el: HTMLElement | SVGElement) => {
    if (el.style.animationPlayState !== 'paused') return;
    el.style.animationPlayState = '';
    for (const one of endlessOn(el)) {
      const at = started.get(one);
      if (at !== undefined && one.playState === 'running') one.startTime = at;
    }
  };

  const watch = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const el = target as HTMLElement | SVGElement;
        if (!el.isConnected) watch.unobserve(el);
        else if (isIntersecting) wake(el);
        else rest(el);
      }
    },
    { rootMargin: NEAR }
  );

  doc.addEventListener('animationstart', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || e.pseudoElement || el.closest('.mood') || endlessOn(el).length === 0) return;
    watch.unobserve(el);
    watch.observe(el);
  });
}
