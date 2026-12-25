import { atom } from 'jotai';

import { friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { store } from '@/infra/store';
import { storedAtom } from '@/infra/stored-atom';

export type UserTab = 'profile' | 'groups' | 'security' | 'notifications' | 'appearance' | 'chat' | 'voice' | 'sidebar' | 'advanced';
export const USER_TABS: readonly UserTab[] = ['profile', 'groups', 'security', 'notifications', 'appearance', 'chat', 'voice', 'sidebar', 'advanced'];

export const DEFAULT_TAB: UserTab = 'appearance';

const DESKTOP_ONLY_TABS: readonly UserTab[] = ['advanced'];
const PHONE_TABS = USER_TABS.filter((tab) => !DESKTOP_ONLY_TABS.includes(tab));

export function tabsFor(mobile: boolean): readonly UserTab[] {
  return mobile ? PHONE_TABS : USER_TABS;
}

export const userModalOpenAtom = atom(false);
export const userPlaceAtom = atom<'list' | 'tab' | 'direct'>('list');
export const userModalOverAtom = atom<string | null>(null);

const storedUserTabAtom = storedAtom<unknown>('settings.userTab.v1', DEFAULT_TAB);
export const userTabAtom = atom((get) => {
  const tab = get(storedUserTabAtom);
  if (tab === 'stats') return 'profile';
  return (USER_TABS as readonly unknown[]).includes(tab) ? (tab as UserTab) : DEFAULT_TAB;
});

export function openUserModal(tab?: UserTab) {
  if (tab) store.set(storedUserTabAtom, tab);
  store.set(userPlaceAtom, tab ? 'direct' : 'list');
  store.set(userModalOpenAtom, true);
}

export function openUserModalOver(opener: string, tab?: UserTab) {
  store.set(userModalOverAtom, opener);
  openUserModal(tab);
}

export function closeUserModal() {
  store.set(userModalOverAtom, null);
  store.set(userModalOpenAtom, false);
}

export function leaveUserModal() {
  if (store.get(userModalOverAtom)) store.set(friendsOpenAtom, false);
  closeUserModal();
}

export function pickTab(tab: UserTab) {
  store.set(storedUserTabAtom, tab);
  if (store.get(userPlaceAtom) === 'list') store.set(userPlaceAtom, 'tab');
}

export function openTabList() {
  store.set(userPlaceAtom, 'list');
}
