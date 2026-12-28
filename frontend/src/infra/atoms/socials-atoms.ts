import { atom } from 'jotai';

import { api } from '@/infra/api';
import { meAtom, onAccountLeft, onOwnRename, sameAccount } from '@/infra/atoms/auth-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { cleanSocials, type Socials } from '@/infra/socials';
import { store } from '@/infra/store';

export const savedSocialsAtom = atom<Record<string, Socials>>({});
export const sendingSocialsAtom = atom<Socials | null>(null);

let turn: Promise<unknown> = Promise.resolve();
let newest = 0;

function socialsAreSaved(name: string, socials: Socials) {
  store.set(savedSocialsAtom, { ...store.get(savedSocialsAtom), [name]: socials });
  const peeks = store.get(peeksAtom);
  const had = peeks[name];
  if (had?.card) store.set(peeksAtom, { ...peeks, [name]: { ...had, card: { ...had.card, socials } } });
}

export async function saveMySocials(name: string, doc: Socials): Promise<Socials> {
  const same = sameAccount();
  const mine = ++newest;
  const nameNow = () => (same() && store.get(meAtom)) || name;
  const send = () => {
    if (!same()) throw new Error('logged out');
    return api.saveSocials(nameNow(), doc);
  };
  store.set(sendingSocialsAtom, doc);
  const sent = turn.then(send, send);
  turn = sent;
  try {
    const kept = cleanSocials((await sent).socials);
    socialsAreSaved(nameNow(), kept);
    return kept;
  } finally {
    if (mine === newest) store.set(sendingSocialsAtom, null);
  }
}

onOwnRename((was, now) => {
  const saved = store.get(savedSocialsAtom);
  if (saved[was]) store.set(savedSocialsAtom, { ...saved, [now]: saved[was] });
});

onAccountLeft(() => {
  newest += 1;
  store.set(sendingSocialsAtom, null);
});
