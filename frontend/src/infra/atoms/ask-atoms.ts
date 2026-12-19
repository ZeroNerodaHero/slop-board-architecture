import { atom } from 'jotai';

import { ASKS_KEY } from '@/contracts/ask';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';

export const friendAsksOpenAtom = atom(false);

export function openFriendAsks() {
  void queryClient.invalidateQueries({ queryKey: ASKS_KEY });
  store.set(friendAsksOpenAtom, true);
}

export function closeFriendAsks() {
  store.set(friendAsksOpenAtom, false);
}

export function asksChanged() {
  void queryClient.invalidateQueries({ queryKey: ASKS_KEY });
}
