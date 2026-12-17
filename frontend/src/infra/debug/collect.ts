import { debug } from '@/infra/debug-flag';
import { TimingsCollector } from '@/infra/debug/collector';

const schedule = (fn: () => void) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
  else setTimeout(fn, 16);
};

export const timings = new TimingsCollector({
  slot: debug,
  host: globalThis,
  origin: () => location.origin,
  clock: () => performance.now(),
  schedule
});

export function startTimings(): void {
  timings.start();
}

export function stopTimings(): void {
  timings.stop();
}
