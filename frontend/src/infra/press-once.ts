import { type Location, createPath } from 'react-router-dom';

import { pageWaits, stepsBackTo } from '@/infra/lazy-load';
import { stepTo } from '@/infra/sheet-back';

interface Routed {
  state: { location: Location };
}

const broughtBy = (state: object | null) => Object.keys(state ?? {}).join(' ');

function goesTo(e: MouseEvent, there: Location, brings: string): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return false;
  const a = e.target.closest('a[href]');
  if (!(a instanceof HTMLAnchorElement) || a.dataset.prefetch === 'off' || a.hasAttribute('download')) return false;
  if ((a.target && a.target !== '_self') || a.origin !== location.origin) return false;
  return createPath(a) === createPath(there) && (a.dataset.brings ?? '') === brings;
}

export function pressOnce(router: Routed, shown: Location): () => void {
  let kept = true;
  const steps = () => (kept && router.state.location.key !== shown.key ? stepsBackTo(shown.key) : null);
  const onClick = (e: MouseEvent) => {
    const coming = router.state.location;
    if (coming.key === shown.key) return;
    if (!pageWaits() && goesTo(e, coming, broughtBy(coming.state as object | null))) return e.preventDefault();
    if (steps() === null || !goesTo(e, shown, '')) return;
    e.preventDefault();
    stepTo(steps);
  };
  document.addEventListener('click', onClick, { capture: true });
  return () => {
    kept = false;
    document.removeEventListener('click', onClick, { capture: true });
  };
}
