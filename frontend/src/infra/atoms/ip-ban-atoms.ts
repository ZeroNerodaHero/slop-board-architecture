import { atom } from 'jotai';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { routeIpBan } from '@/infra/ip-ban';
import { store } from '@/infra/store';

export const ipBannedAtom = atom<string | null>(null);

export function showIpBan(err: unknown, group: string): boolean {
  return routeIpBan(err, group, (banned) => store.set(ipBannedAtom, banned));
}

export function closeIpBan() {
  store.set(ipBannedAtom, null);
}

onAccountLeft(closeIpBan);
