import { sameAccount } from '@/infra/atoms/auth-atoms';
import { useWindowUp } from '@/shared-components/window-hold';

export type Run = (work: () => Promise<unknown>, doing?: string) => Promise<void>;

export function useLateError(run: Run) {
  const here = useWindowUp();
  return (doing?: string) => {
    const same = sameAccount();
    return (err: unknown): boolean => {
      if (here.current) return false;
      if (same()) void run(() => Promise.reject(err), doing);
      return true;
    };
  };
}
