import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';

import { ASKS_KEY, getAsks } from '@/contracts/ask';
import { meAtom } from '@/infra/atoms/auth-atoms';

export function useAsks() {
  const me = useAtomValue(meAtom);
  return useQuery({ queryKey: [...ASKS_KEY, me ?? ''], queryFn: getAsks });
}
