import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { api, type Explore, type Trending } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { isOwnExplore } from '@/infra/atoms/groups-atoms';
import { comesBack, loadOptions, useFirstLoad } from '@/infra/first-load';
import { onPrefetch, prefetch, takePrefetched } from '@/infra/prefetch';
import { useLastCopy } from '@/infra/last-copy';
import { groupsCopy, TRENDING } from '@/infra/last-groups';
import { lastWho, tellWho } from '@/infra/last-who';
import { queryClient, TAB_LONG } from '@/infra/query-client';
import { store } from '@/infra/store';
import { olderThanOrRegrouped } from '@/infra/tab-return';

const EXPLORE = 'explore';

const askTrending = () => api.trendingGroups(loadOptions(TRENDING));

export const homeGroups = () => takePrefetched<Trending>('home:trending')?.answer ?? askTrending();

export const trendingQuery = { queryKey: TRENDING, queryFn: homeGroups, refetchInterval: 60_000, refetchOnWindowFocus: olderThanOrRegrouped(60_000), meta: comesBack(), ...TAB_LONG };

let me = store.get(meAtom);
store.sub(meAtom, () => {
  const was = me;
  me = store.get(meAtom);
  if (was === undefined) {
    tellJoined();
    tellOwn();
  }
  if (was === undefined || was === me) return;
  const { queryKey } = trendingQuery;
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<Trending>(queryKey, (old) => old && { ...old, groups: old.groups.map((group) => ({ ...group, mine: false })) });
  void queryClient.invalidateQueries({ queryKey });
});

onPrefetch('home', () => {
  prefetch('home:trending', null, 'drop', askTrending);
});

function tellJoined() {
  const answer = queryClient.getQueryData<Trending>(TRENDING);
  if (answer && store.get(meAtom)) tellWho({ joined: answer.groups.filter((group) => group.mine).map((group) => group.name) });
}

function tellOwn() {
  const found = queryClient.getQueryData<Explore>([EXPLORE]);
  if (found && isOwnExplore(found) && store.get(meAtom)) tellWho({ own: { yours: found.yours, cap: found.groups_per_owner } });
}

queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.action.type !== 'success') return;
  const [name] = event.query.queryKey;
  if (name === TRENDING[0]) tellJoined();
  else if (name === EXPLORE) tellOwn();
});

export function useTrending() {
  const query = useQuery(trendingQuery);
  const { failure, retry } = useFirstLoad(TRENDING, query.refetch);
  const last = useLastCopy(groupsCopy);
  const joined = query.data ? undefined : lastWho()?.joined;
  const kept = useMemo(() => last && { ...last, groups: last.groups.map((group) => ({ ...group, mine: !!joined?.includes(group.name) })) }, [last, joined]);
  const data = query.data ?? kept;
  return { data, failed: (!!failure || !!query.error) && !data, asking: query.isFetching && !failure, retry: () => void retry() };
}
