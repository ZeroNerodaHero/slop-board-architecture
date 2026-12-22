import { meAtom, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';

export const PRIVATE_READ = { staleTime: 30_000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always' } as const;

export function dropOnSignChange(queryKey: readonly string[]) {
  store.sub(meAtom, () => queryClient.removeQueries({ queryKey }));
  store.sub(viewerUnsureAtom, () => {
    if (!store.get(viewerUnsureAtom)) void queryClient.invalidateQueries({ queryKey });
  });
}
