import { atom } from 'jotai';

import { personOpened } from '@/infra/double-press';
import { store } from '@/infra/store';

export interface ProfilePopupTarget {
  name: string;
  verified: boolean;
  oauth_verified?: boolean;
  avatar: number | null;
  has_page?: boolean;
}

export const seenPagesAtom = atom<Record<string, { has: boolean; at: number }>>({});

export function notePage(name: string, has: boolean) {
  store.set(seenPagesAtom, { ...store.get(seenPagesAtom), [name]: { has, at: Date.now() } });
}

export const profilePopupAtom = atom<ProfilePopupTarget | null>(null);

export function openProfilePopup(target: ProfilePopupTarget) {
  personOpened();
  store.set(profilePopupAtom, target);
}

export function closeProfilePopup() {
  store.set(profilePopupAtom, null);
}
