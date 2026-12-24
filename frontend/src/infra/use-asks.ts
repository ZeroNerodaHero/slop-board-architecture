import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';

import { ASKS_KEY, getAsks } from '@/contracts/ask';
import { meAtom, viewerIs } from '@/infra/atoms/auth-atoms';
import { againOptions, comesBack } from '@/infra/first-load';
import { dropOnSignChange, PRIVATE_READ } from '@/infra/private-read';

dropOnSignChange({ queryKey: ASKS_KEY });

export const asksKey = (me: string | null | undefined) => [...ASKS_KEY, me ?? ''];

export function useAsks(refetchOnMount: true | 'always' = true) {
  const me = useAtomValue(meAtom);
  const queryKey = asksKey(me);
  return useQuery({ ...PRIVATE_READ, queryKey, queryFn: () => getAsks(againOptions(queryKey)), enabled: () => viewerIs(me), refetchOnMount, meta: me ? comesBack() : undefined });
}
