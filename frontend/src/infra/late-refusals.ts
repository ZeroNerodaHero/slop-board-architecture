import { atom } from 'jotai';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';
import { type Unsaved, withMore } from '@/infra/unsaved';

export interface Refusal {
  group: string;
  title: string | null;
  unsaved: Unsaved;
}

export const refusalsAtom = atom<readonly Refusal[]>([]);

const titles = new Map<string, string>();
let pageUp: string | null = null;

const titleOf = (group: string): string => titles.get(group) ?? group;

export const nameGroup = (group: string, title: string): void => void titles.set(group, title);

export function groupPageUp(group: string): () => void {
  pageUp = group;
  return () => {
    if (pageUp === group) pageUp = null;
    store.set(
      refusalsAtom,
      store.get(refusalsAtom).map((one) => (one.group === group && one.title === null ? { ...one, title: titleOf(group) } : one))
    );
  };
}

export function tellRefusal(group: string, unsaved: Unsaved): void {
  const now = store.get(refusalsAtom);
  const was = now.find((one) => one.group === group);
  store.set(
    refusalsAtom,
    was
      ? now.map((one) => (one === was ? { ...was, unsaved: withMore(was.unsaved, unsaved) } : one))
      : [...now, { group, title: pageUp === group ? null : titleOf(group), unsaved }]
  );
}

export const closeRefusal = (group: string): void =>
  store.set(
    refusalsAtom,
    store.get(refusalsAtom).filter((one) => one.group !== group)
  );

onAccountLeft(() => store.set(refusalsAtom, []));
