import { api, type Trending } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { onPrefetch, prefetch, takePrefetched } from '@/infra/prefetch';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';
import { olderThanOrRegrouped } from '@/infra/tab-return';

export const homeGroups = () => takePrefetched<Trending>('home:trending')?.answer ?? api.trendingGroups();

export const trendingQuery = { queryKey: ['trending'], queryFn: homeGroups, refetchInterval: 60_000, refetchOnWindowFocus: olderThanOrRegrouped(60_000) };

let me = store.get(meAtom);
store.sub(meAtom, () => {
  const was = me;
  me = store.get(meAtom);
  if (was === undefined || was === me) return;
  const { queryKey } = trendingQuery;
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<Trending>(queryKey, (old) => old && { ...old, groups: old.groups.map((group) => ({ ...group, mine: false })) });
  void queryClient.invalidateQueries({ queryKey });
});

onPrefetch('home', () => {
  prefetch('home:trending', null, 'drop', () => api.trendingGroups());
});
