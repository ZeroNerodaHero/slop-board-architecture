import { atom } from 'jotai';

import { api } from '@/infra/api';
import { meAtom, onAccountLeft, onOwnRename, sameAccount } from '@/infra/atoms/auth-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { cleanSocials, type Socials, socialsKey } from '@/infra/socials';
import { store } from '@/infra/store';

export const savedSocialsAtom = atom<Record<string, Socials>>({});
export const sendingSocialsAtom = atom<Socials | null>(null);

type Stored = { key: string; kept: Socials } | null;

let turn: Promise<Stored> = Promise.resolve(null);
let newest = 0;
let asked: { key: string; answer: Promise<Socials | null> } | null = null;

function socialsAreSaved(name: string, socials: Socials) {
  store.set(savedSocialsAtom, { ...store.get(savedSocialsAtom), [name]: socials });
  const peeks = store.get(peeksAtom);
  const had = peeks[name];
  if (had?.card) store.set(peeksAtom, { ...peeks, [name]: { ...had, card: { ...had.card, socials } } });
}

export function saveMySocials(name: string, doc: Socials): Promise<Socials | null> {
  const key = socialsKey(doc);
  if (asked?.key === key) return asked.answer;
  const answer = sendInTurn(name, doc, key);
  asked = { key, answer };
  return answer;
}

async function sendInTurn(name: string, doc: Socials, key: string): Promise<Socials | null> {
  const same = sameAccount();
  const mine = ++newest;
  const nameNow = () => (same() && store.get(meAtom)) || name;
  let passed = false;
  const send = async (stored: Stored): Promise<Stored> => {
    if (!same()) throw new Error('logged out');
    passed = mine !== newest;
    if (passed || stored?.key === key) return stored;
    const kept = cleanSocials((await api.saveSocials(nameNow(), doc)).socials);
    socialsAreSaved(nameNow(), kept);
    return { key, kept };
  };
  store.set(sendingSocialsAtom, doc);
  const sent = turn.then(send, () => send(null));
  turn = sent;
  try {
    const stored = await sent;
    return passed || !stored ? null : stored.kept;
  } finally {
    if (mine === newest) {
      asked = null;
      turn = Promise.resolve(null);
      store.set(sendingSocialsAtom, null);
    }
  }
}

onOwnRename((was, now) => {
  const saved = store.get(savedSocialsAtom);
  if (saved[was]) store.set(savedSocialsAtom, { ...saved, [now]: saved[was] });
});

onAccountLeft(() => {
  newest += 1;
  asked = null;
  turn = turn.then(
    () => null,
    () => null
  );
  store.set(sendingSocialsAtom, null);
});
