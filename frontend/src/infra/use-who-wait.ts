import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';

const LONGEST_MS = 400;

export function useWhoWait(): boolean {
  const known = useAtomValue(meAtom) !== undefined;
  const [over, setOver] = useState(known);
  if (known && !over) setOver(true);
  useEffect(() => {
    if (over) return;
    const timer = setTimeout(() => setOver(true), LONGEST_MS);
    return () => clearTimeout(timer);
  }, [over]);
  return !over;
}
