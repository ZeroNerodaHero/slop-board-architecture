import { atom } from 'jotai';

import { ASKS_KEY } from '@/contracts/ask';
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

export function asksStale() {
  void queryClient.invalidateQueries({ queryKey: ASKS_KEY, refetchType: 'none' });
}
