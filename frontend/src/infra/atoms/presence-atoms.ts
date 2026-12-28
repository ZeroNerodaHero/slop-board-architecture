import { atom, type Atom } from 'jotai';

import { api, messageOf } from '@/infra/api';
import { onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { startSave } from '@/infra/atoms/profile-refusals';
import type { Presence, PresenceChoice } from '@/infra/frames';
import { isValidName } from '@/infra/names';
import { store } from '@/infra/store';

export type { Presence, PresenceChoice } from '@/infra/frames';

export const PRESENCE_WORD: Record<Presence, string> = { offline: 'offline', online: 'online', dnd: 'do not disturb' };
export const PRESENCE_TEXT: Record<Presence, string> = { online: 'text-increase', dnd: 'text-decrease', offline: 'text-textSecondary' };
export const PRESENCE_RANK: Record<Presence, number> = { online: 0, dnd: 1, offline: 2 };

export const PRESENCE_CHOICES: readonly PresenceChoice[] = ['online', 'dnd', 'invisible'];

export const myPresenceAtom = atom<Presence>('offline');
export const presenceChoiceAtom = atom<PresenceChoice>('online');
export const presenceChoiceNoteAtom = atom('');
let savedChoice: PresenceChoice = 'online';

export const presencesAtom = atom<ReadonlyMap<string, Presence>>(new Map());
const perName = new Map<string, Atom<Presence>>();

export function presenceOfAtom(name: string): Atom<Presence> {
  let a = perName.get(name);
  if (!a) {
    a = atom((get) => get(presencesAtom).get(name) ?? 'offline');
    perName.set(name, a);
  }
  return a;
}

export function presenceChanged(name: string, presence: Presence) {
  const current = store.get(presencesAtom);
  if (current.get(name) === presence) return;
  const next = new Map(current);
  next.set(name, presence);
  store.set(presencesAtom, next);
}

export function identifiedAs(name: string | null, presence: Presence, choice: PresenceChoice) {
  store.set(myPresenceAtom, name === null ? 'offline' : presence);
  savedChoice = choice;
  store.set(presenceChoiceAtom, choice);
}

export function presenceLost() {
  store.set(myPresenceAtom, 'offline');
}

export async function setPresenceChoice(name: string, choice: PresenceChoice): Promise<boolean> {
  if (!isValidName(name)) {
    store.set(presenceChoiceNoteAtom, 'pick a name first');
    return false;
  }
  const same = sameAccount();
  store.set(presenceChoiceAtom, choice);
  store.set(presenceChoiceNoteAtom, '');
  const turn = startSave('presence');
  try {
    const saved = await api.setPresence(name, choice);
    if (!same()) return true;
    turn.saved();
    savedChoice = saved.status;
    store.set(presenceChoiceAtom, saved.status);
    store.set(myPresenceAtom, saved.presence);
    return true;
  } catch (err) {
    if (!same() || !turn.refused()) return true;
    store.set(presenceChoiceAtom, savedChoice);
    store.set(presenceChoiceNoteAtom, `not saved: ${messageOf(err)}`);
    return false;
  }
}

export function clearPresenceNote() {
  store.set(presenceChoiceNoteAtom, '');
}

onAccountLeft(() => {
  savedChoice = 'online';
  clearPresenceNote();
});
