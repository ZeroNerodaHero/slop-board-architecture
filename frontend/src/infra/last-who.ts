import { useAtomValue } from 'jotai';

import { loginAnswered, meAtom, myIdAtom, onAccountLeft, onNobody } from '@/infra/atoms/auth-atoms';
import { allNumbers, allText, everyRow, isFields, lastCopy, textOrNull, type Whole } from '@/infra/last-copy';
import { lastLogin } from '@/infra/login-mark';
import type { MyThread } from '@/infra/my-threads';
import { store } from '@/infra/store';

const STARS = 24;
const PLACES = 300;

export interface Stars {
  watches: (MyThread & { unread: number })[];
  away: string[];
}

export interface Who {
  login: string;
  id: string | null;
  name: string | null;
  avatar: number | null;
  joined: string[];
  stars?: Stars;
}

type Told = Partial<Pick<Who, 'avatar' | 'joined' | 'stars'>>;

let told: Told = {};

const placeOf = ({ board, slug }: MyThread) => `${board}/${slug}`;

function slimStars({ watches, away }: Stars, share: number): Stars {
  const most = Math.round(STARS * share);
  return { watches: watches.slice(0, most), away: [...watches.slice(most).map(placeOf), ...away].slice(0, Math.round(PLACES * share)) };
}

const allWords = (raw: unknown): boolean => Array.isArray(raw) && raw.every((one) => typeof one === 'string');

const areStars = (raw: unknown): boolean =>
  isFields(raw) &&
  allWords(raw.away) &&
  !!everyRow(raw.watches, (row) => allText(row, 'board', 'slug', 'subject') && allNumbers(row, 'hue', 'at', 'unread') && [row.text, row.excerpt, row.thumb].every(textOrNull));

const copy = lastCopy<Who>({
  name: 'who',
  most: 24_000,
  now,
  slim: ({ stars, ...who }, share) => ({ ...who, ...(stars && { stars: slimStars(stars, share) }) }),
  open(raw) {
    if (!isFields(raw) || !allText(raw, 'login') || ![raw.id, raw.name].every(textOrNull)) return null;
    if (raw.avatar !== null && !Number.isFinite(raw.avatar)) return null;
    return allWords(raw.joined) && (raw.stars === undefined || areStars(raw.stars)) ? (raw as unknown as Who) : null;
  }
});

function now(): Whole<Who> | null {
  const name = store.get(meAtom);
  if (name === undefined || !loginAnswered()) return null;
  const was = lastWho();
  const { avatar = was?.avatar ?? null, joined = was?.joined ?? [], stars = was?.stars } = told;
  return { data: { login: lastLogin(), id: store.get(myIdAtom), name, avatar, joined, stars }, at: Date.now() };
}

export function lastWho(): Who | undefined {
  const who = copy.read();
  const me = store.get(meAtom);
  return who && who.login === lastLogin() && (me === undefined || me === who.name) ? who : undefined;
}

export function useLastWho(): Who | undefined {
  return useAtomValue(meAtom) === undefined ? lastWho() : undefined;
}

export function tellWho(more: Told) {
  told = { ...told, ...more };
  if (store.get(meAtom) !== undefined) copy.changed();
}

store.sub(meAtom, () => {
  if (store.get(meAtom) !== undefined) copy.changed();
});

onAccountLeft(() => {
  told = {};
  copy.drop();
  if (store.get(meAtom) !== undefined) copy.changed();
});

onNobody(() => {
  if (typeof copy.read()?.name === 'string') copy.drop();
});
