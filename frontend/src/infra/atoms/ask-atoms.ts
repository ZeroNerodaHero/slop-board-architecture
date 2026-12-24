import { atom } from 'jotai';

import { ASKS_KEY, type GetAsksResponse, outgoingAsks } from '@/contracts/ask';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';

export type FriendTab = 'friends' | 'incoming' | 'outgoing';

export const friendManagerAtom = atom<FriendTab | null>(null);

export function openFriendManager(tab: FriendTab) {
  void queryClient.invalidateQueries({ queryKey: ASKS_KEY });
  store.set(friendManagerAtom, tab);
}

export function closeFriendManager() {
  store.set(friendManagerAtom, null);
}

export function asksChanged() {
  void queryClient.invalidateQueries({ queryKey: ASKS_KEY });
}

const SOON_MS = 300;
let soon: ReturnType<typeof setTimeout> | null = null;

export function asksChangedSoon() {
  asksStale();
  soon ??= setTimeout(() => {
    soon = null;
    asksChanged();
  }, SOON_MS);
}

export function sentAsksChangedSoon() {
  const shown = queryClient.getQueryCache().findAll({ queryKey: ASKS_KEY, type: 'active' });
  if (shown.some(({ state }) => state.fetchStatus !== 'idle' || outgoingAsks(state.data as GetAsksResponse | undefined).length > 0)) asksChangedSoon();
  else asksStale();
}

export function asksStale() {
  void queryClient.invalidateQueries({ queryKey: ASKS_KEY, refetchType: 'none' });
}
