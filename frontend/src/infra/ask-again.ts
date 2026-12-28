import { mayRecover, refusedForMs } from '@/infra/atoms/auth-atoms';
import { retryDelay } from '@/infra/rt/wire';

export const SLOW_MS = 10_000;
const RETURN_GAP_MS = 2_000;
const MISSES_ON_RETURN = 3;
const RETURNS = ['online', 'focus', 'pageshow'];

export interface AskAgain {
  asking: () => void;
  missed: (err: unknown) => boolean;
  missing: () => boolean;
  waiting: () => boolean;
  returned: () => void;
  stop: () => void;
}

export function askAgain(ask: () => void, wanted: () => boolean, tries = Infinity, givenBack = 0, onReturn: () => void = () => undefined): AskAgain {
  let misses = 0;
  let notBefore = 0;
  let busy = false;
  let next: { at: number; timer: ReturnType<typeof setTimeout> } | null = null;

  const dropNext = () => {
    clearTimeout(next?.timer);
    next = null;
  };
  const askAt = (at: number) => {
    if (next && next.at <= at) return;
    dropNext();
    const run = () => {
      next = null;
      if (document.visibilityState === 'visible' && wanted()) ask();
    };
    next = { at, timer: setTimeout(run, Math.max(0, at - Date.now())) };
  };
  const returned = () => {
    if (misses === 0 || busy || document.visibilityState !== 'visible') return;
    misses = Math.min(misses, misses < tries ? MISSES_ON_RETURN : tries - givenBack);
    askAt(Math.max(Date.now(), notBefore));
  };
  const heard = () => {
    onReturn();
    returned();
  };
  const listen = () => {
    for (const type of RETURNS) window.addEventListener(type, heard);
    document.addEventListener('visibilitychange', heard);
  };
  const unlisten = () => {
    for (const type of RETURNS) window.removeEventListener(type, heard);
    document.removeEventListener('visibilitychange', heard);
  };

  return {
    asking: () => {
      dropNext();
      busy = true;
    },
    missed: (err) => {
      if (!mayRecover(err)) return false;
      busy = false;
      if (misses === 0) listen();
      misses += 1;
      const refused = refusedForMs(err);
      notBefore = Date.now() + Math.max(RETURN_GAP_MS, refused);
      if (misses < tries) askAt(Date.now() + refused + retryDelay(misses, Math.random));
      return true;
    },
    missing: () => misses > 0,
    waiting: () => next !== null,
    returned,
    stop: () => {
      dropNext();
      if (misses > 0) unlisten();
      misses = 0;
      notBefore = 0;
      busy = false;
    }
  };
}
