import { sameAccount } from '@/infra/atoms/auth-atoms';
import { linkReturnsAtom } from '@/infra/atoms/room-atoms';
import { Overtaken, surelyNotDone } from '@/infra/press';
import type { About } from '@/infra/refusal-told';
import { store } from '@/infra/store';
import type { Unsaved } from '@/infra/unsaved';
import { useWindowUp } from '@/shared-components/window-hold';

export interface Own {
  press?: string;
  thing?: string;
  named?: string;
  asks?: string;
  isTried?: boolean;
  isPress?: boolean;
  returns?: number;
  about?: Partial<Omit<About, 'member' | 'unlisted'>> & { member?: string; until?: number };
}

export type Run = (work: (() => Promise<unknown>) | null, doing?: string, what?: string, afterClose?: (err: unknown) => Unsaved, own?: Own) => Promise<void>;

export function useLateError(run: Run) {
  const here = useWindowUp();
  return (doing?: string, what?: string, own?: Own) => {
    if (here.current && own?.isPress !== false) void run(null, doing, what, undefined, own);
    const same = sameAccount();
    const returns = store.get(linkReturnsAtom);
    return (err: unknown, cause = err): boolean => {
      if (err instanceof Overtaken || !same()) return true;
      if (here.current) return false;
      void run(() => Promise.reject(err), doing, what, undefined, { ...own, returns, isTried: !surelyNotDone(cause) });
      return true;
    };
  };
}
