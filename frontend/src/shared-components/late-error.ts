import { sameAccount } from '@/infra/atoms/auth-atoms';
import { Overtaken } from '@/infra/press';
import type { Unsaved } from '@/infra/unsaved';
import { useWindowUp } from '@/shared-components/window-hold';

export type Run = (work: () => Promise<unknown>, doing?: string, what?: string, afterClose?: (err: unknown) => Unsaved, press?: string) => Promise<void>;

export function useLateError(run: Run) {
  const here = useWindowUp();
  return (doing?: string, what?: string) => {
    const same = sameAccount();
    return (err: unknown): boolean => {
      if (err instanceof Overtaken || !same()) return true;
      if (here.current) return false;
      void run(() => Promise.reject(err), doing, what);
      return true;
    };
  };
}
