import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';

import { ASKS_KEY, getAsks } from '@/contracts/ask';
import { meAtom, viewerIs } from '@/infra/atoms/auth-atoms';
import { dropOnSignChange, PRIVATE_READ } from '@/infra/private-read';

dropOnSignChange({ queryKey: ASKS_KEY });

export function useAsks(refetchOnMount: true | 'always' = true) {
  const me = useAtomValue(meAtom);
  return useQuery({ ...PRIVATE_READ, queryKey: [...ASKS_KEY, me ?? ''], queryFn: getAsks, enabled: () => viewerIs(me), refetchOnMount });
}
