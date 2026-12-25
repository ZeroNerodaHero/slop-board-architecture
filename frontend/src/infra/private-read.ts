import type { QueryFilters } from '@tanstack/react-query';

import { meAtom, onViewerChange, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';

export const PRIVATE_READ = { staleTime: 30_000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always' } as const;

export function dropOnSignChange(which: QueryFilters) {
  store.sub(meAtom, () => queryClient.removeQueries(which));
  store.sub(viewerUnsureAtom, () => {
    if (viewerSure()) void queryClient.invalidateQueries(which);
  });
}

export function resetOnSignChange(which: QueryFilters) {
  const askAgain = async () => {
    await queryClient.cancelQueries(which);
    await queryClient.invalidateQueries(which);
  };
  onViewerChange((was) => void (was === null ? askAgain() : queryClient.resetQueries(which)));
  store.sub(viewerUnsureAtom, () => {
    if (viewerSure()) void askAgain();
  });
}
