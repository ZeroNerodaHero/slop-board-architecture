import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';

import { ASKS_KEY, getAsks } from '@/contracts/ask';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { PRIVATE_READ, staleOnSignChange } from '@/infra/private-read';

staleOnSignChange(ASKS_KEY);

export function useAsks(refetchOnMount: true | 'always' = true) {
  const me = useAtomValue(meAtom);
  return useQuery({ ...PRIVATE_READ, queryKey: [...ASKS_KEY, me ?? ''], queryFn: getAsks, refetchOnMount });
}
