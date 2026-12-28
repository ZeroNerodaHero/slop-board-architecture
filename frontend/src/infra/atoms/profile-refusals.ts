import { atom, type PrimitiveAtom } from 'jotai';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

export type ProfileSave = 'links' | 'username' | 'presence' | 'picture';

export const lateRefusalsAtom = atom<Readonly<Partial<Record<ProfileSave, string>>>>({});

export const standingAtom = atom<Readonly<Partial<Record<ProfileSave, number>>>>({});

const newest: Partial<Record<ProfileSave, number>> = {};

let tabsUp = 0;

export function startSave(save: ProfileSave): { isNewest: () => boolean; saved: () => void; refused: () => boolean } {
  const mine = (newest[save] ?? 0) + 1;
  newest[save] = mine;
  const isNewest = () => newest[save] === mine;
  return {
    isNewest,
    saved() {
      const { [save]: refused = 0, ...rest } = store.get(standingAtom);
      if (mine < refused) return;
      store.set(standingAtom, rest);
      closeLate(save);
    },
    refused() {
      if (!isNewest()) return false;
      store.set(standingAtom, { ...store.get(standingAtom), [save]: mine });
      closeLate(save);
      return true;
    }
  };
}

export function profileTabUp(): () => void {
  tabsUp += 1;
  return () => {
    tabsUp -= 1;
  };
}

export const settingsTells = (): boolean => tabsUp > 0;

export function tellLate(save: ProfileSave, why: string) {
  store.set(lateRefusalsAtom, { ...store.get(lateRefusalsAtom), [save]: why });
}

export function tellIfTabGone(save: ProfileSave, note: PrimitiveAtom<string>) {
  const why = store.get(note);
  if (!why || settingsTells()) return;
  store.set(note, '');
  tellLate(save, why.replace(/^not saved: /, ''));
}

export function closeLate(save: ProfileSave) {
  const { [save]: _, ...rest } = store.get(lateRefusalsAtom);
  store.set(lateRefusalsAtom, rest);
}

onAccountLeft(() => {
  store.set(lateRefusalsAtom, {});
  store.set(standingAtom, {});
});
