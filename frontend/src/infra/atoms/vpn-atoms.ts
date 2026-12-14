import { atom } from 'jotai';

import { store } from '@/infra/store';
import { onVpn } from '@/infra/vpn';

export const vpnAtom = atom(false);

export function showVpn() {
  store.set(vpnAtom, true);
}

export function closeVpn() {
  store.set(vpnAtom, false);
}

onVpn(showVpn);
