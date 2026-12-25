import { createContext, useContext, useEffect } from 'react';

export type UseLine = (on: boolean) => void;

export const LineInUse = createContext<UseLine | null>(null);

export function useLineInUse(on: boolean) {
  const use = useContext(LineInUse);
  useEffect(() => {
    if (!on || !use) return;
    use(true);
    return () => use(false);
  }, [on, use]);
}
