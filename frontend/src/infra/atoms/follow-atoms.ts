import { atom } from 'jotai';

import { api, cleanSearch, type Followed, isMissingPage, linesInTime, messageOf, nameMatches, quietly, type RequestOptions, SEARCH_ANYWHERE_FROM, SEARCH_LIMIT, type SearchHit, statusOf, type UserCard } from '@/infra/api';
import { askAgain, SLOW_MS } from '@/infra/ask-again';
import { NoAnswer, Stay } from '@/infra/ask-beside';
import { accountAtom, loadMe, meAtom, onOwnRename, onViewerChange, refusedForMs, untilViewerSure, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { PRESENCE_RANK } from '@/infra/atoms/presence-atoms';
import { onEvents } from '@/infra/events';
import { markFoundPerson } from '@/infra/found-marks';
import { lastLogin } from '@/infra/login-mark';
import { isValidName } from '@/infra/names';
import { askOwn } from '@/infra/own-reads';
import { store } from '@/infra/store';
import { storedAtom } from '@/infra/stored-atom';

const loginFollowingAtom = atom<Followed[] | undefined>(undefined);
export const followingAtom = atom((get) => {
  const me = get(meAtom);
  if (me) return get(loginFollowingAtom);
  return me === null ? get(guestFollowingAtom) : undefined;
});
export const sentRequestsAtom = atom((get) =>
  get(meAtom)
    ? (get(loginFollowingAtom) ?? []).filter((f) => !f.mutual).sort((a, b) => Date.parse(b.followed_at) - Date.parse(a.followed_at))
    : []
);
const pressedAtom = atom<string[]>([]);
export const followingNamesAtom = atom((get) => {
  const me = get(meAtom);
  if (me === null) return new Set(get(guestFollowsAtom).map((f) => f.name));
  return new Set(me ? (get(loginFollowingAtom)?.map((f) => f.name) ?? get(pressedAtom)) : []);
});
export const friendsOpenAtom = atom(false);
export const followNoteAtom = atom('');
export const followingFailedAtom = atom(false);
export const followsSettledAtom = atom((get) => {
  const me = get(meAtom);
  return me === null || (!!me && (get(loginFollowingAtom) !== undefined || get(followingFailedAtom)));
});

export const searchQueryAtom = atom('');
export interface SearchAnswer {
  hits: SearchHit[];
  settled: boolean;
  failed?: boolean;
}
export const searchResultsAtom = atom<SearchAnswer>({ hits: [], settled: true });

const TRIES = 5;
const TRIES_ON_RETURN = 2;
const CATCH_UP_MS = 1_000;

const SEARCH_WAIT_MS = 200;
const SEARCH_FRESH_MS = 30_000;
const answers = new Map<string, { hits: SearchHit[]; at: number }>();
let searchTimer: number | undefined;
let searchStay: Stay | null = null;

export interface Peek {
  card: UserCard;
  at: number;
}
export const peeksAtom = atom<Record<string, Peek>>({});
export const goneNamesAtom = atom<Record<string, true>>({});
export const peeksForgottenAtom = atom(0);
const PEEK_FRESH_MS = 30_000;
const peeking = new Map<string, Promise<void>>();

let viewer = 0;
let catchingUp = false;
onViewerChange(() => {
  viewer += 1;
  catchingUp = false;
  peeking.clear();
  dropFollowingAsk();
  searchStay?.end();
});
let lineOf = store.get(meAtom);
store.sub(accountAtom, () => {
  if (lineOf !== undefined) clearLine();
  lineOf = store.get(meAtom);
});
onOwnRename((was, now) => {
  for (const press of lostPresses.values()) if (press.me === was) press.me = now;
});

let asking: Promise<void> | null = null;
let followingStay: Stay | null = null;
let silentAsk: Stay | null = null;
const followingAgain = askAgain(
  () => void askFollowing(),
  () => !!store.get(meAtom) && viewerSure(),
  TRIES,
  TRIES_ON_RETURN
);
const searchAgain = askAgain(
  () => void search(cleanSearch(store.get(searchQueryAtom))),
  () => cleanSearch(store.get(searchQueryAtom)) !== '',
  TRIES,
  TRIES_ON_RETURN
);

function askNow() {
  followingAgain.returned();
  searchAgain.returned();
}

function dropFollowingAsk() {
  asking = null;
  followingStay?.end();
  followingStay = null;
  silentAsk = null;
}

let linkWasOpen = false;
let linksOpened = 0;
onEvents((event) => {
  if (event.type !== 'link' || event.phase !== 'open') return;
  linksOpened += 1;
  if (linkWasOpen && !followingAgain.missing() && (asking || store.get(loginFollowingAtom))) void catchUpFollowing();
  askNow();
  linkWasOpen = true;
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) followingAgain.returned();
});

export function loadFollowing(): Promise<void> {
  const me = store.get(meAtom);
  if (me === undefined) return Promise.resolve();
  if (me === null) return loadGuestFollowing();
  store.set(followingFailedAtom, false);
  if (asking) return asking;
  followingAgain.stop();
  return askFollowing();
}

export function retryFollowing(): Promise<void> {
  if (silentAsk) dropFollowingAsk();
  return loadFollowing();
}

function askFollowing(): Promise<void> {
  const me = store.get(meAtom);
  const login = lastLogin();
  const link = linksOpened;
  const again = followingAgain.missing();
  const wanted = () => asking === promise;
  const slow = setTimeout(() => {
    if (wanted()) store.set(followingFailedAtom, true);
  }, SLOW_MS);
  const heard = () => {
    clearTimeout(slow);
    if (silentAsk === stay) silentAsk = null;
  };
  const answered = (res: Response) => {
    heard();
    if (res.ok && wanted()) store.set(followingFailedAtom, false);
  };
  const stay = new Stay(wanted);
  followingStay = stay;
  silentAsk = stay;
  followingAgain.asking();
  const answer = again ? linesInTime((wait) => api.following({ ...wait, answered, report: false }), wanted, stay) : api.following({ beside: stay, answered });
  const promise: Promise<void> = answer
    .then((list) => {
      if (asking !== promise || store.get(meAtom) !== me) return;
      if (login !== lastLogin() || !viewerSure()) throw new Error('login changed');
      followingAgain.stop();
      store.set(followingFailedAtom, false);
      store.set(loginFollowingAtom, list);
      settleLost(me, list);
    })
    .catch((err: unknown) => {
      if (asking !== promise || store.get(meAtom) !== me) return;
      store.set(followingFailedAtom, true);
      if (!followingAgain.missed(err)) followingAgain.stop();
      else if (link !== linksOpened) followingAgain.returned();
    })
    .finally(() => {
      heard();
      if (asking === promise) asking = null;
    });
  asking = promise;
  return promise;
}

export function forgetFollowing() {
  dropFollowingAsk();
  followingAgain.stop();
  store.set(loginFollowingAtom, undefined);
  store.set(pressedAtom, []);
  store.set(followingFailedAtom, false);
  store.set(guestAskedAtom, false);
  answers.clear();
  setSearchQuery('');
  store.set(peeksAtom, {});
  store.set(goneNamesAtom, {});
  store.set(peeksForgottenAtom, (n) => n + 1);
}

export function loadPeek(name: string, visit = false): Promise<void> {
  return askPeek(name, { beside: new Stay() }, visit && store.get(meAtom) === name).catch(() => undefined);
}

export function askPeek(name: string, options?: RequestOptions, anew = false): Promise<void> {
  const had = store.get(peeksAtom)[name];
  if (!anew && had && Date.now() - had.at < PEEK_FRESH_MS) return Promise.resolve();
  let peek = anew ? undefined : peeking.get(name);
  if (!peek) {
    const from = viewer;
    const hear = askOwn(name);
    const mine: Promise<void> = api
      .user(name, options)
      .then((card) => {
        if (from !== viewer) return askPeek(name, options);
        store.set(peeksAtom, { ...store.get(peeksAtom), [name]: { card, at: Date.now() } });
        hear(card);
        if (store.get(goneNamesAtom)[name]) {
          const rest = { ...store.get(goneNamesAtom) };
          delete rest[name];
          store.set(goneNamesAtom, rest);
        }
      })
      .catch((err: unknown) => {
        if (from !== viewer) return askPeek(name, options);
        if (!isMissingPage(err)) throw err;
        store.set(goneNamesAtom, { ...store.get(goneNamesAtom), [name]: true });
      })
      .finally(() => {
        if (peeking.get(name) === mine) peeking.delete(name);
      });
    peek = mine;
    peeking.set(name, mine);
  }
  return peek;
}

function markSearch(name: string, following: boolean) {
  const mark = (hits: SearchHit[]) => hits.map((hit) => (hit.name === name ? { ...hit, following } : hit));
  const shown = store.get(searchResultsAtom);
  store.set(searchResultsAtom, { ...shown, hits: mark(shown.hits) });
  for (const [letters, answer] of answers) answers.set(letters, { ...answer, hits: mark(answer.hits) });
  markFoundPerson(name, following);
}

function markPeek(name: string, following: boolean) {
  const peeks = store.get(peeksAtom);
  const had = peeks[name];
  if (!had || had.card.following === following) return;
  const followers = typeof had.card.followers === 'number' ? Math.max(0, had.card.followers + (following ? 1 : -1)) : had.card.followers;
  store.set(peeksAtom, { ...peeks, [name]: { ...had, card: { ...had.card, followers, following } } });
}

export function askAfterChange(): Promise<void> {
  dropFollowingAsk();
  return Promise.race([loadFollowing(), new Promise<void>((done) => setTimeout(done, SLOW_MS))]);
}

export async function catchUpFollowing(): Promise<void> {
  if (catchingUp || !store.get(meAtom)) return;
  catchingUp = true;
  const from = viewer;
  await new Promise((done) => setTimeout(done, CATCH_UP_MS));
  await untilViewerSure();
  while (asking && from === viewer) await asking;
  if (from !== viewer) return;
  catchingUp = false;
  if (followingAgain.missing()) followingAgain.returned();
  else await askFollowing();
}

const UNREACHED = 'could not reach the server';
const LATE_FRAME_MS = 120_000;

interface LostPress {
  me: string;
  adds: boolean;
  until: number;
}

const lostPresses = new Map<string, LostPress>();
let noted: LostPress | null = null;

function clearLine() {
  store.set(followNoteAtom, '');
  noted = null;
}

function startPress(name: string) {
  clearLine();
  lostPresses.delete(name);
}

function stillShown(from: number, me: string): boolean {
  return from === store.get(accountAtom) || store.get(meAtom) === me;
}

function pressFailed(from: number, was: string, name: string, adds: boolean, err: unknown) {
  const same = from === store.get(accountAtom);
  if (same) {
    clearLine();
    store.set(followNoteAtom, `not ${adds ? 'added' : 'removed'}: ${messageOf(err)}`);
  }
  const status = statusOf(err) ?? 0;
  const me = store.get(meAtom);
  if ((status >= 400 && status < 500) || !me || !stillShown(from, was)) return;
  const press = { me, adds, until: Date.now() + LATE_FRAME_MS };
  if (same) noted = press;
  lostPresses.set(name, press);
  void catchUpFollowing();
}

function settleLost(me: string | null | undefined, list: Followed[]) {
  for (const [name, press] of lostPresses) {
    if (press.me !== me || list.some((f) => f.name === name) !== press.adds) continue;
    lostPresses.delete(name);
    if (noted === press) store.set(followNoteAtom, '');
  }
}

export function awaitsLostPress(): boolean {
  const me = store.get(meAtom);
  return [...lostPresses.values()].some((press) => press.me === me && Date.now() < press.until);
}

export async function follow(name: string): Promise<boolean> {
  startPress(name);
  await loadMe();
  const me = store.get(meAtom);
  if (me === null) return followAsGuest(name);
  if (me === undefined) {
    store.set(followNoteAtom, `not added: ${UNREACHED}`);
    return false;
  }
  const from = store.get(accountAtom);
  try {
    await api.follow(name);
  } catch (err) {
    pressFailed(from, me, name, true, err);
    return false;
  }
  if (!stillShown(from, me)) return true;
  const list = store.get(loginFollowingAtom);
  if (!list) store.set(pressedAtom, [...store.get(pressedAtom), name]);
  else if (!list.some((f) => f.name === name)) {
    store.set(loginFollowingAtom, [
      ...list,
      { name, verified: false, avatar: null, bio: '', presence: 'offline', followed_at: new Date().toISOString() }
    ]);
  }
  markSearch(name, true);
  markPeek(name, true);
  void askAfterChange();
  return true;
}

export async function unfollow(name: string): Promise<boolean> {
  startPress(name);
  await loadMe();
  const me = store.get(meAtom);
  if (me === null) return unfollowAsGuest(name);
  if (me === undefined) {
    store.set(followNoteAtom, `not removed: ${UNREACHED}`);
    return false;
  }
  const from = store.get(accountAtom);
  try {
    await api.unfollow(name);
  } catch (err) {
    pressFailed(from, me, name, false, err);
    return false;
  }
  if (!stillShown(from, me)) return true;
  store.set(
    loginFollowingAtom,
    store.get(loginFollowingAtom)?.filter((f) => f.name !== name)
  );
  store.set(
    pressedAtom,
    store.get(pressedAtom).filter((pressed) => pressed !== name)
  );
  markSearch(name, false);
  markPeek(name, false);
  if (asking) void askAfterChange();
  return true;
}

function order(hits: SearchHit[], q: string): SearchHit[] {
  return [...hits].sort(
    (a, b) =>
      Number(b.name === q) - Number(a.name === q) ||
      PRESENCE_RANK[a.presence] - PRESENCE_RANK[b.presence] ||
      Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)) ||
      Number(b.verified) - Number(a.verified) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

function recall(q: string, failed = false): boolean {
  if (!q) {
    store.set(searchResultsAtom, { hits: [], settled: true });
    return true;
  }
  const now = Date.now();
  const kept = answers.get(q);
  if (kept && now - kept.at < SEARCH_FRESH_MS) {
    store.set(searchResultsAtom, { hits: order(kept.hits, q), settled: true });
    return true;
  }
  const anywhere = q.length >= SEARCH_ANYWHERE_FROM;
  let hits: SearchHit[] = [];
  for (const [letters, answer] of answers) {
    if (now - answer.at >= SEARCH_FRESH_MS || answer.hits.length >= SEARCH_LIMIT) continue;
    if (letters.length >= SEARCH_ANYWHERE_FROM !== anywhere) continue;
    if (anywhere ? q.includes(letters) : q.startsWith(letters)) {
      hits = answer.hits.filter((hit) => nameMatches(hit.name, q));
      break;
    }
  }
  store.set(searchResultsAtom, { hits: order(hits, q), settled: false, failed });
  return false;
}

export function setSearchQuery(raw: string) {
  store.set(searchQueryAtom, raw);
  window.clearTimeout(searchTimer);
  searchTimer = undefined;
  searchAgain.stop();
  searchStay?.leave();
  searchStay = null;
  const q = cleanSearch(raw);
  if (recall(q)) return;
  searchTimer = window.setTimeout(() => void search(q), SEARCH_WAIT_MS);
}

async function search(q: string): Promise<void> {
  const from = viewer;
  const link = linksOpened;
  const again = searchAgain.missing();
  const stay = new Stay();
  searchStay = stay;
  searchAgain.asking();
  try {
    const hits = await api.search(q, again ? quietly(true) : { beside: stay });
    if (from !== viewer) return;
    const now = Date.now();
    for (const [letters, answer] of answers) {
      if (now - answer.at >= SEARCH_FRESH_MS) answers.delete(letters);
    }
    answers.set(q, { hits, at: now });
    const held = cleanSearch(store.get(searchQueryAtom));
    const shown = store.get(searchResultsAtom);
    if (held === q) searchAgain.stop();
    if (held === q || !shown.settled) recall(held, held !== q && shown.failed);
  } catch (err) {
    const shown = store.get(searchResultsAtom);
    if (from !== viewer || stay !== searchStay || shown.settled) return;
    if (!searchAgain.missed(err)) searchAgain.stop();
    else if (link !== linksOpened) searchAgain.returned();
    if (!searchAgain.waiting() || refusedForMs(err) > 0 || err instanceof NoAnswer) store.set(searchResultsAtom, { ...shown, failed: true });
  }
}

const GUEST_FOLLOWS_MAX = 50;

interface GuestFollow {
  name: string;
  at: string;
}

const storedGuestFollowsAtom = storedAtom<unknown>('follows', []);
const guestFollowsAtom = atom((get) => validGuestFollows(get(storedGuestFollowsAtom)));

function validGuestFollows(raw: unknown): GuestFollow[] {
  const out: GuestFollow[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (out.length >= GUEST_FOLLOWS_MAX) break;
    if (!item || typeof item !== 'object') continue;
    const { name, at } = item as Record<string, unknown>;
    if (typeof name !== 'string' || !isValidName(name) || typeof at !== 'string' || out.some((f) => f.name === name)) continue;
    out.push({ name, at });
  }
  return out;
}

const guestAskedAtom = atom(false);

const guestFollowingAtom = atom((get): Followed[] | undefined => {
  const kept = get(guestFollowsAtom);
  if (kept.length === 0) return [];
  if (!get(guestAskedAtom)) return undefined;
  const peeks = get(peeksAtom);
  return kept
    .map(({ name, at }): Followed => {
      const card = peeks[name]?.card;
      const presence = card?.presence ?? 'offline';
      return {
        name,
        verified: card?.verified ?? false,
        avatar: card?.avatar ?? null,
        bio: card?.bio ?? '',
        presence,
        followed_at: at,
        mutual: false
      };
    })
    .sort((a, b) => PRESENCE_RANK[a.presence] - PRESENCE_RANK[b.presence]);
});

async function loadGuestFollowing(): Promise<void> {
  await Promise.all(store.get(guestFollowsAtom).map((f) => loadPeek(f.name)));
  store.set(guestAskedAtom, true);
}

function followAsGuest(name: string): boolean {
  if (!isValidName(name)) {
    store.set(followNoteAtom, 'not followed: bad name');
    return false;
  }
  const kept = store.get(guestFollowsAtom);
  if (kept.some((f) => f.name === name)) return true;
  if (kept.length >= GUEST_FOLLOWS_MAX) {
    store.set(followNoteAtom, `not followed: ${GUEST_FOLLOWS_MAX} is the max. unfollow one`);
    return false;
  }
  store.set(storedGuestFollowsAtom, [{ name, at: new Date().toISOString() }, ...kept]);
  void loadFollowing();
  return true;
}

function unfollowAsGuest(name: string): boolean {
  store.set(
    storedGuestFollowsAtom,
    store.get(guestFollowsAtom).filter((f) => f.name !== name)
  );
  return true;
}
