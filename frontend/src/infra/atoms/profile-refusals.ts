import { atom, type PrimitiveAtom } from 'jotai';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

export type ProfileSave = 'links' | 'username' | 'presence' | 'picture';

export const lateRefusalsAtom = atom<Readonly<Partial<Record<ProfileSave, string>>>>({});

let tabsUp = 0;

export function profileTabUp(): () => void {
  tabsUp += 1;
  return () => {
    tabsUp -= 1;
  };
}

export function tellLate(save: ProfileSave, why: string) {
  store.set(lateRefusalsAtom, { ...store.get(lateRefusalsAtom), [save]: why });
}

export function tellIfTabGone(save: ProfileSave, note: PrimitiveAtom<string>) {
  const why = store.get(note);
  if (!why || tabsUp > 0) return;
  store.set(note, '');
  tellLate(save, why.replace(/^not saved: /, ''));
}

export function closeLate(save: ProfileSave) {
  const { [save]: _, ...rest } = store.get(lateRefusalsAtom);
  store.set(lateRefusalsAtom, rest);
}

onAccountLeft(() => store.set(lateRefusalsAtom, {}));
