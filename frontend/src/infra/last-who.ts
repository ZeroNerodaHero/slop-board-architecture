import { useAtomValue } from 'jotai';

import { loginAnswered, meAtom, myIdAtom, onAccountLeft, onNobody } from '@/infra/atoms/auth-atoms';
import { allNumbers, allText, everyRow, isFields, lastCopy, numberOrNull, textOrNull, type Whole } from '@/infra/last-copy';
import type { Server } from '@/infra/api';
import { lastLogin } from '@/infra/login-mark';
import type { MyThread } from '@/infra/my-threads';
import { store } from '@/infra/store';

const STARS = 24;
const PLACES = 300;
const OWN = 40;

export interface Stars {
  watches: (MyThread & { unread: number })[];
  away: string[];
}

export type OwnGroup = Pick<
  Server,
  'name' | 'slug' | 'title' | 'tag' | 'badge' | 'color' | 'text_color' | 'about' | 'icon' | 'banner' | 'public' | 'members' | 'mine' | 'owner' | 'favorite'
>;

export interface OwnGroups {
  yours: OwnGroup[];
  cap?: number;
}

export interface Who {
  login: string;
  id: string | null;
  name: string | null;
  avatar: number | null;
  joined: string[];
  stars?: Stars;
  own?: OwnGroups;
}

type Told = Partial<Pick<Who, 'avatar' | 'joined' | 'stars' | 'own'>>;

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

const slimOwn = ({ name, slug, title, tag, badge, color, text_color, about, icon, banner, public: open, members, owner, favorite }: OwnGroup): OwnGroup => ({
  name, slug, title, tag, badge, color, text_color, about, icon, banner, public: open, members, mine: true, owner, favorite
});

const areOwn = (raw: unknown): boolean =>
  isFields(raw) &&
  numberOrNull(raw.cap) &&
  !!everyRow(
    raw.yours,
    (row) => allText(row, 'name', 'badge', 'color', 'about') && allNumbers(row, 'members') && [row.title, row.text_color].every(textOrNull) && [row.tag, row.icon, row.banner].every(numberOrNull)
  );

const copy = lastCopy<Who>({
  name: 'who',
  most: 36_000,
  now,
  slim: ({ stars, own, ...who }, share) => ({
    ...who,
    ...(stars && { stars: slimStars(stars, share) }),
    ...(own && { own: { ...own, yours: own.yours.slice(0, Math.round(OWN * share)).map(slimOwn) } })
  }),
  open(raw) {
    if (!isFields(raw) || !allText(raw, 'login') || ![raw.id, raw.name].every(textOrNull)) return null;
    if (raw.avatar !== null && !Number.isFinite(raw.avatar)) return null;
    return allWords(raw.joined) && (raw.stars === undefined || areStars(raw.stars)) && (raw.own === undefined || areOwn(raw.own)) ? (raw as unknown as Who) : null;
  }
});

function now(): Whole<Who> | null {
  const name = store.get(meAtom);
  if (name === undefined || !loginAnswered()) return null;
  const was = lastWho();
  const { avatar = was?.avatar ?? null, joined = was?.joined ?? [], stars = was?.stars, own = was?.own } = told;
  return { data: { login: lastLogin(), id: store.get(myIdAtom), name, avatar, joined, stars, own }, at: Date.now() };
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

export function forgetOwn(group: string) {
  const has = (own?: OwnGroups) => !!own?.yours.some(({ name }) => name === group);
  const without = (own: OwnGroups): OwnGroups => ({ ...own, yours: own.yours.filter(({ name }) => name !== group) });
  if (told.own && has(told.own)) tellWho({ own: without(told.own) });
  if (lastWho()) copy.patch((who) => (who.own && has(who.own) ? { ...who, own: without(who.own) } : who));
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
