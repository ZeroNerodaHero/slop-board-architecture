import { atom } from 'jotai';

import { api } from '@/infra/api';
import { meAtom, onAccountLeft, onOwnRename, sameAccount } from '@/infra/atoms/auth-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { readAgain } from '@/infra/atoms/profile-atoms';
import { type Newest, newestOf } from '@/infra/newest';
import { onOwnReads } from '@/infra/own-reads';
import { cleanSocials, type Socials, socialsKey } from '@/infra/socials';
import { groundAfter, hasLanded, mergeSocials, type SocialsRows, type Unsure } from '@/infra/socials-merge';
import { store } from '@/infra/store';

export const savedSocialsAtom = atom<Record<string, Socials>>({});
export const sendingSocialsAtom = atom<SocialsRows | null>(null);

export interface Ground {
  now: SocialsRows;
  unsure?: Unsure | null;
}
const grounds = new WeakMap<SocialsRows, Ground>();
export const groundOf = (rows: SocialsRows): Ground => grounds.get(rows) ?? { now: rows };

const turns = new Map<string, Promise<unknown>>();
let newest = 0;

let logins = 0;
const heard = new Map<string, Newest<Socials>>();
const heardIn = new WeakMap<Newest<Socials>, number>();

function linksOf(name: string): Newest<Socials> {
  const had = heard.get(name);
  if (had && (store.get(meAtom) !== name || heardIn.get(had) === logins)) return had;
  const links: Newest<Socials> = newestOf(socialsKey, () => heard.get(store.get(meAtom) ?? '') === links && readAgain());
  heardIn.set(links, logins);
  heard.set(name, links);
  return links;
}

function showSocials(name: string) {
  const socials = heard.get(name)?.now();
  if (!socials) return;
  if (store.get(savedSocialsAtom)[name] !== socials) store.set(savedSocialsAtom, { ...store.get(savedSocialsAtom), [name]: socials });
  const peeks = store.get(peeksAtom);
  const had = peeks[name];
  if (had?.card && had.card.socials !== socials) store.set(peeksAtom, { ...peeks, [name]: { ...had, card: { ...had.card, socials } } });
}

async function newestSocials(nameNow: () => string, same: () => boolean): Promise<Socials> {
  const name = nameNow();
  const known = linksOf(name);
  const hear = known.ask();
  try {
    const { socials, rev } = await api.newestUser(name);
    if (!socials) throw new Error('could not load your links');
    const links = cleanSocials(socials);
    if (!same()) return links;
    hear(links, rev);
    showSocials(name);
    return known.orNewer(links, rev);
  } catch (err) {
    if (same() && nameNow() !== name) return newestSocials(nameNow, same);
    throw err;
  }
}

export async function saveMySocials(name: string, doc: SocialsRows, ground: Ground): Promise<Socials> {
  if (store.get(meAtom) !== name) throw new Error('logged out');
  const same = sameAccount();
  const mine = ++newest;
  const nameNow = () => (same() && store.get(meAtom)) || name;
  const send = async () => {
    if (!same()) throw new Error('logged out');
    const now = await newestSocials(nameNow, same);
    if (!same()) throw new Error('logged out');
    const { unsure } = ground;
    const landed = !unsure || hasLanded(unsure.sent, unsure.before, now);
    if (unsure) ground.now = landed ? unsure.words : groundAfter(ground.now, unsure, doc, now);
    const merged = mergeSocials(ground.now, doc, now);
    let kept = now;
    if (!landed || socialsKey(merged) !== socialsKey(now)) {
      ground.unsure = { words: doc, sent: merged, before: now };
      const links = linksOf(nameNow());
      const out = links.send();
      const saved = await api.saveSocials(nameNow(), merged);
      kept = cleanSocials(saved.socials);
      out.landed(kept, saved.rev);
      if (store.get(meAtom) === nameNow() && heard.get(nameNow()) !== links) void readAgain();
    }
    ground.now = doc;
    ground.unsure = null;
    return kept;
  };
  grounds.set(doc, ground);
  store.set(sendingSocialsAtom, doc);
  const sent = (turns.get(nameNow()) ?? Promise.resolve()).then(send, send);
  turns.set(nameNow(), sent);
  try {
    const kept = await sent;
    showSocials(nameNow());
    return kept;
  } finally {
    for (const [key, last] of turns) if (last === sent) turns.delete(key);
    if (mine === newest) store.set(sendingSocialsAtom, null);
  }
}

onOwnReads((name, what, early) => {
  if (store.get(meAtom) !== name && !(what === 'page' && heard.has(name))) return null;
  const links = linksOf(name);
  const hear = links.ask(early);
  return ({ socials, rev }) => {
    if (!socials) return;
    hear(cleanSocials(socials), store.get(meAtom) === name ? rev : undefined);
    if (heard.get(name) === links) showSocials(name);
  };
});

onOwnRename((was, now) => {
  const links = heard.get(was);
  if (links) heard.set(now, links);
  heard.delete(was);
  const waits = turns.get(was);
  if (waits) turns.set(now, waits);
  turns.delete(was);
  const { [was]: saved, ...others } = store.get(savedSocialsAtom);
  if (saved) store.set(savedSocialsAtom, { ...others, [now]: saved });
});

onAccountLeft(() => {
  newest += 1;
  logins += 1;
  store.set(sendingSocialsAtom, null);
});
