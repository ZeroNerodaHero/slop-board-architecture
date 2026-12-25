import { type Location, createPath } from 'react-router-dom';

import { pageWaits } from '@/infra/lazy-load';

interface Routed {
  state: { location: Location };
}

const broughtBy = (state: object | null) => Object.keys(state ?? {}).join(' ');

function goesTo(e: MouseEvent, there: Location): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return false;
  const a = e.target.closest('a[href]');
  if (!(a instanceof HTMLAnchorElement) || a.dataset.prefetch === 'off' || a.hasAttribute('download')) return false;
  if ((a.target && a.target !== '_self') || a.origin !== location.origin) return false;
  return createPath(a) === createPath(there) && (a.dataset.brings ?? '') === broughtBy(there.state as object | null);
}

export function pressOnce(router: Routed, shown: Location): () => void {
  const onClick = (e: MouseEvent) => {
    const coming = router.state.location;
    if (coming.key !== shown.key && !pageWaits() && goesTo(e, coming)) e.preventDefault();
  };
  document.addEventListener('click', onClick, { capture: true });
  return () => document.removeEventListener('click', onClick, { capture: true });
}
