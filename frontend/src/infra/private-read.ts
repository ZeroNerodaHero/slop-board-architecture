import { meAtom } from '@/infra/atoms/auth-atoms';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';

export const PRIVATE_READ = { staleTime: 30_000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always' } as const;

export function staleOnSignChange(queryKey: readonly string[]) {
  let before = store.get(meAtom);
  store.sub(meAtom, () => {
    const known = before !== undefined;
    before = store.get(meAtom);
    if (known) void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  });
}
