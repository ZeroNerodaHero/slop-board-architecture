import { atom } from 'jotai';

import { api, type SiteFlags } from '@/infra/api';
import { store } from '@/infra/store';

export const DEFAULT_FLAGS: SiteFlags = { live_public: true, boards_enabled: false, studio: true };

export const flagsAtom = atom<SiteFlags>(DEFAULT_FLAGS);

let asked: Promise<void> | null = null;

export function loadFlags(): Promise<void> {
  if (!asked) {
    asked = api
      .flags()
      .then((flags) => {
        store.set(flagsAtom, flags);
      })
      .catch(() => {
        asked = null;
      });
  }
  return asked;
}
