import { atom } from 'jotai';

import { favoritesFirst, favoritesInOrder } from '@/app/home/arrange';
import { askAgain, SLOW_MS } from '@/infra/ask-again';
import { Stay } from '@/infra/ask-beside';
import { api, type Explore, type Group, type NewGroup, type Server, mayDiscover, messageOf, onGroupEdit, statusOf } from '@/infra/api';
import { mayRecover, meAtom, onAccountLeft, onViewerChange, sameAccount, untilViewerSure, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { reconnectChat } from '@/infra/atoms/chat-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { groupWent, ownGroupsTold } from '@/infra/atoms/group-tidy';
import { showIpBan } from '@/infra/atoms/ip-ban-atoms';
import { loadMyEmotes } from '@/infra/emotes';
import { groupNow, hearOwedRoom, roomAtom } from '@/infra/atoms/room-atoms';
import { onEvents } from '@/infra/events';
import { heldFailure, keepStay, refreshComesBack, stillRead } from '@/infra/first-load';
import { marksNow, pressMark, withFavorite, withOwnMarks } from '@/infra/own-marks';
import { forgetOwn } from '@/infra/last-who';
import { lastLogin } from '@/infra/login-mark';
import { kept, press, surelyNotDone } from '@/infra/press';
import { resetOnSignChange } from '@/infra/private-read';
import { queryClient } from '@/infra/query-client';
import { nameGroup, tellEnd } from '@/infra/refusal-told';
import { CHECK_SPREAD_MS } from '@/infra/rt/core';
import { NO_DRAFT_KEPT_MS, sendKey } from '@/infra/send-key';
import { store } from '@/infra/store';
import { groupsMark } from '@/infra/tab-return';

export const groupsAtom = atom<Group[]>([]);
export const groupsLoadedAtom = atom<boolean | undefined>(undefined);
export const groupsBusyAtom = atom(false);
export const groupsStatusAtom = atom('');
export const joinErrorAtom = atom('');
export const myGroupsAtom = atom((get) => get(groupsAtom).filter((g) => g.mine));
export const myBadgesAtom = atom((get) => {
  const mine = get(myGroupsAtom);
  const primary = mine.find((g) => g.primary);
  return primary ? [primary] : mine.slice(0, 1);
});
export const myServersAtom = atom<Server[] | undefined>(undefined);
export const publicServersAtom = atom<Server[] | undefined>(undefined);
export const groupIconsAtom = atom((get) => {
  const icons = new Map<string, number | null>();
  const heard = (name: string, icon: number | null | undefined) => {
    if (icon !== undefined) icons.set(name, icon);
  };
  for (const group of get(groupsAtom)) heard(group.name, group.icon);
  for (const server of get(publicServersAtom) ?? []) heard(server.name, server.icon);
  for (const server of get(myServersAtom) ?? []) heard(server.name, server.icon);
  const room = get(roomAtom);
  if (room) heard(room.name, room.icon);
  return icons;
});
export const groupBannersAtom = atom((get) => {
  const banners = new Map<string, number | null>();
  const heard = (name: string, banner: number | null | undefined) => {
    if (banner !== undefined) banners.set(name, banner);
  };
  for (const group of get(groupsAtom)) heard(group.name, group.banner);
  for (const server of get(publicServersAtom) ?? []) heard(server.name, server.banner);
  for (const server of get(myServersAtom) ?? []) heard(server.name, server.banner);
  const room = get(roomAtom);
  if (room) heard(room.name, room.banner);
  return banners;
});
export const groupColorsAtom = atom((get) => {
  const colors = new Map<string, string>();
  for (const group of get(groupsAtom)) colors.set(group.name, group.color);
  for (const server of get(publicServersAtom) ?? []) colors.set(server.name, server.color);
  for (const server of get(myServersAtom) ?? []) colors.set(server.name, server.color);
  const room = get(roomAtom);
  if (room?.color) colors.set(room.name, room.color);
  return colors;
});

export const groupInksAtom = atom((get) => {
  const inks = new Map<string, string | null>();
  const heard = (name: string, ink: string | null | undefined) => {
    if (ink !== undefined) inks.set(name, ink);
  };
  for (const group of get(groupsAtom)) heard(group.name, group.text_color);
  for (const server of get(publicServersAtom) ?? []) heard(server.name, server.text_color);
  for (const server of get(myServersAtom) ?? []) heard(server.name, server.text_color);
  const room = get(roomAtom);
  if (room) heard(room.name, room.text_color);
  return inks;
});

export const groupTickersAtom = atom((get) => {
  const tickers = new Map<string, string>();
  for (const group of get(groupsAtom)) tickers.set(group.name, group.badge);
  for (const server of get(publicServersAtom) ?? []) tickers.set(server.name, server.badge);
  for (const server of get(myServersAtom) ?? []) tickers.set(server.name, server.badge);
  const room = get(roomAtom);
  if (room?.badge) tickers.set(room.name, room.badge);
  return tickers;
});

function rebadge(name: string, badge: string) {
  const swap = <T extends { name: string; badge: string }>(list: T[]): T[] =>
    list.some((g) => g.name === name && g.badge !== badge) ? list.map((g) => (g.name === name ? { ...g, badge } : g)) : list;
  store.set(groupsAtom, swap(store.get(groupsAtom)));
  const mine = store.get(myServersAtom);
  if (mine) store.set(myServersAtom, swap(mine));
  const others = store.get(publicServersAtom);
  if (others) store.set(publicServersAtom, swap(others));
  queryClient.setQueryData<Explore>(['explore'], (found) => found && { ...found, yours: swap(found.yours), discover: swap(found.discover) });
}

function recolor(name: string, color: string, textColor: string | null) {
  const paint = <T extends { name: string; color: string; text_color?: string | null }>(list: T[]): T[] =>
    list.some((g) => g.name === name && (g.color !== color || (g.text_color ?? null) !== textColor))
      ? list.map((g) => (g.name === name ? { ...g, color, text_color: textColor } : g))
      : list;
  store.set(groupsAtom, paint(store.get(groupsAtom)));
  const mine = store.get(myServersAtom);
  if (mine) store.set(myServersAtom, paint(mine));
  const others = store.get(publicServersAtom);
  if (others) store.set(publicServersAtom, paint(others));
  queryClient.setQueryData<Explore>(['explore'], (found) => found && { ...found, yours: paint(found.yours), discover: paint(found.discover) });
}

function retitle(name: string, title: string) {
  const rename = <T extends { name: string; title?: string | null }>(list: T[]): T[] =>
    list.some((g) => g.name === name && g.title !== title) ? list.map((g) => (g.name === name ? { ...g, title } : g)) : list;
  store.set(groupsAtom, rename(store.get(groupsAtom)));
  const mine = store.get(myServersAtom);
  if (mine) store.set(myServersAtom, rename(mine));
  const others = store.get(publicServersAtom);
  if (others) store.set(publicServersAtom, rename(others));
  queryClient.setQueryData<Explore>(['explore'], (found) => found && { ...found, yours: rename(found.yours), discover: rename(found.discover) });
}

let fetchedRank: ReadonlyMap<string, number> = new Map();

function markFavorite(name: string, favorite: boolean) {
  const mark = <T extends { name: string; favorite?: boolean }>(list: T[]): T[] => list.map((g) => (g.name === name ? { ...g, favorite } : g));
  store.set(groupsAtom, mark(store.get(groupsAtom)));
  const mine = store.get(myServersAtom);
  if (mine) store.set(myServersAtom, favoritesInOrder(mark(mine), fetchedRank));
  queryClient.setQueryData<Explore>(['explore'], (found) => found && { ...found, yours: mark(found.yours) });
  const room = store.get(roomAtom);
  if (room?.name === name && !!room.favorite !== favorite) store.set(roomAtom, withFavorite(room, favorite));
}

const nameHeld = (name: string, told?: string | null) => {
  const title = told ?? [...(store.get(myServersAtom) ?? []), ...store.get(groupsAtom)].find((g) => g.name === name)?.title;
  if (title) nameGroup(name, title);
};

export async function setGroupFavorite(name: string, favorite: boolean): Promise<boolean> {
  const same = sameAccount();
  const settle = pressMark(name, null, favorite, !favorite);
  const end = (done: boolean) => {
    const now = settle(done);
    if (now) markFavorite(name, now.on);
    return done;
  };
  markFavorite(name, favorite);
  const doing = favorite ? 'favorited' : 'unfavorited';
  try {
    await press<object | null>({
      at: [name, 'favorite'],
      wants: favorite,
      doing,
      tries: `${favorite ? 'favorite' : 'unfavorite'} group`,
      send: () => (favorite ? api.favoriteGroup(name) : api.unfavoriteGroup(name)),
      look: () => groupNow(name).then((now) => kept(!!now.favorite === favorite))
    });
    return end(true);
  } catch (err) {
    end(false);
    if (!same()) return false;
    nameHeld(name);
    tellEnd(name, doing, undefined, err, () => undefined);
    return false;
  }
}

let roomColor: { name: string; color: string; ink: string | null } | null = null;
store.sub(roomAtom, () => {
  const room = store.get(roomAtom);
  const was = roomColor;
  roomColor = room ? { name: room.name, color: room.color, ink: room.text_color ?? null } : null;
  if (room && roomColor && was?.name === room.name && (was.color !== room.color || was.ink !== roomColor.ink) && room.color) recolor(room.name, room.color, roomColor.ink);
});

let roomTitle: { name: string; title: string | null } | null = null;
store.sub(roomAtom, () => {
  const room = store.get(roomAtom);
  const was = roomTitle;
  roomTitle = room ? { name: room.name, title: room.title ?? null } : null;
  if (room?.title && was?.name === room.name && was.title !== room.title) retitle(room.name, room.title);
});

let roomBadge: { name: string; badge: string } | null = null;
store.sub(roomAtom, () => {
  const room = store.get(roomAtom);
  const was = roomBadge;
  roomBadge = room ? { name: room.name, badge: room.badge } : null;
  if (room?.badge && was?.name === room.name && was.badge !== room.badge) rebadge(room.name, room.badge);
});

let askingServers: Promise<void> | null = null;
let serversStamp = 0;
let serversAsks = 0;
let serversNeeded = 0;
let serversLanded = 0;
let serversAt = 0;
export const SERVERS_FRESH_MS = 10_000;

interface HeldExplore {
  mark: string;
  sure: string;
  found: Explore;
  at: number;
  askedAt: number;
}

const EXPLORE = ['explore'];
let exploreEdits = 0;
let exploreDoubts = 0;
let exploreStirs = 0;
let exploreViewers = 0;
let exploreVisitor: number | null = null;
let exploreAsks = 0;
let exploreLanded = 0;
let askingExplore: { sure: string; answer: Promise<Explore>; slow: Set<() => void> } | null = null;
let heldExplore: HeldExplore | null = null;
const exploreStays = new Map<number, Stay>();

const exploreKnown = () => `${exploreEdits} ${groupsMark()}`;
const exploreSure = () => `${exploreDoubts} ${exploreKnown()}`;
const exploreMark = () => `${exploreStirs} ${exploreSure()}`;
const exploreEdited = () => {
  exploreEdits += 1;
};
const exploreDoubted = () => {
  exploreDoubts += 1;
};

const exploreRead = () => signedIn() || stillRead(EXPLORE);

const withPresses = (found: Explore, askedAt: number): Explore => ({ ...found, yours: found.yours.map((server) => withOwnMarks(server, askedAt)) });

function freshExplore() {
  if (!viewerSure() || heldExplore?.mark !== exploreMark()) return null;
  const { found, at, askedAt } = heldExplore;
  const age = Date.now() - at;
  return age >= 0 && age < SERVERS_FRESH_MS ? { found: withPresses(found, askedAt), at } : null;
}

function endExplores(before = Infinity) {
  for (const [ask, stay] of exploreStays) if (ask < before) stay.end();
}

function askExplore(slow = new Set<() => void>(), again = false): Promise<Explore> {
  const sure = exploreSure();
  if (askingExplore?.sure === sure) {
    for (const run of slow) askingExplore.slow.add(run);
    return askingExplore.answer;
  }
  const mark = exploreMark();
  const known = exploreKnown();
  const viewer = exploreViewers;
  const askedAt = marksNow();
  const ask = ++exploreAsks;
  const stay = new Stay(exploreRead);
  exploreStays.set(ask, stay);
  keepStay(EXPLORE, stay);
  let late = false;
  const overtaken = () => ask < exploreLanded || (again || late ? sure !== exploreSure() : mark !== exploreMark());
  const newest = () => {
    if (viewer !== exploreViewers) throw new Error('another account');
    if (ask < exploreLanded && heldExplore?.sure === exploreSure()) return withPresses(heldExplore.found, heldExplore.askedAt);
    return freshExplore()?.found ?? askExplore(slow, true);
  };
  const letGo = () => {
    if (askingExplore?.answer === answer) askingExplore = null;
  };
  const limit = setTimeout(() => {
    late = true;
    letGo();
    for (const run of slow) run();
  }, SLOW_MS);
  const answer: Promise<Explore> = api
    .explore(serversAgain.missing() || !!heldFailure(EXPLORE), stay)
    .finally(() => {
      exploreStays.delete(ask);
      clearTimeout(limit);
      letGo();
    })
    .then(
      (answered) => {
        const found: Explore = { ...answered, whose: viewer };
        if (overtaken()) {
          if (known === exploreKnown() && viewerSure() && store.get(meAtom) && store.get(myServersAtom) === undefined) showServers(withPresses(found, askedAt), 0);
          return newest();
        }
        exploreLanded = ask;
        heldExplore = { mark, sure, found, at: Date.now(), askedAt };
        endExplores(ask);
        return withPresses(found, askedAt);
      },
      (err) => {
        if (overtaken()) return newest();
        throw err;
      }
    );
  askingExplore = { sure, answer, slow };
  return answer;
}

export function loadExplore(): Explore | Promise<Explore> {
  const firstLoad = queryClient.getQueryData(EXPLORE) === undefined;
  return (firstLoad && freshExplore()?.found) || askExplore();
}

export const exploreQuery = { queryKey: EXPLORE, queryFn: loadExplore, meta: refreshComesBack() };

onGroupEdit(exploreEdited);
onViewerChange((was) => {
  exploreVisitor = was === null ? exploreViewers : null;
  exploreViewers += 1;
  exploreEdited();
  endExplores();
});
store.sub(viewerUnsureAtom, exploreEdited);
store.sub(roomAtom, () => {
  if (store.get(roomAtom)) exploreStirs += 1;
});

export const exploreViewer = (): number => exploreViewers;
export const isOwnExplore = (found: Explore): boolean => found.whose === exploreViewers;
export const isVisitorExplore = (found: Explore): boolean => exploreVisitor !== null && found.whose === exploreVisitor && found.yours.length === 0;

resetOnSignChange({ queryKey: EXPLORE });

let named = { me: store.get(meAtom), login: lastLogin() };
store.sub(meAtom, () => {
  const was = named;
  named = { me: store.get(meAtom), login: lastLogin() };
  if (was.me === undefined && was.login !== named.login) void queryClient.resetQueries({ queryKey: EXPLORE });
});

let groupsStamp = 0;
let groupsAsks = 0;
let groupsNeeded = 0;
let groupsShown = 0;
let groupsHeard = 0;
let groupsAskedAt: number | null = null;
let listsSince: number | null = null;
const groupsTold = new Map<string, { at: number; how: 'joined' | 'left' | 'deleted' }>();

function heardSince(groups: Group[], asked: number): Group[] {
  let now = groups;
  for (const [name, { at, how }] of groupsTold) {
    if (at <= asked) continue;
    const held = now.find((g) => g.name === name);
    if (how === 'joined') {
      const server = store.get(myServersAtom)?.find((s) => s.name === name);
      if (!server || held?.mine) continue;
      const joined: Group = { ...server, mine: true, made_by: held?.made_by ?? null, primary: false };
      now = held ? now.map((g) => (g === held ? joined : g)) : [...now, joined];
    } else if (held && (how === 'deleted' || held.public === false)) now = now.filter((g) => g !== held);
    else if (held?.mine) now = now.map((g) => (g === held ? { ...g, mine: false, primary: false, favorite: false } : g));
  }
  return now;
}

function followGroups() {
  if (groupsAskedAt !== null) store.set(groupsAtom, heardSince(store.get(groupsAtom), groupsAskedAt));
}

function hearGroup(name: string, how: 'joined' | 'left' | 'deleted') {
  groupsTold.set(name, { at: ++groupsHeard, how });
  followGroups();
}

onViewerChange(() => {
  groupsStamp += 1;
  groupsAskedAt = null;
  listsSince = null;
  groupsAgain.stop();
  groupsTold.clear();
  store.set(
    groupsAtom,
    store.get(groupsAtom).filter((g) => !g.mine)
  );
  store.set(groupsLoadedAtom, undefined);
});

const signedIn = () => !!store.get(meAtom) && viewerSure();
const groupsAgain = askAgain(() => void loadGroups(true, true), signedIn);
const NOT_LOADED = 'not loaded: ';

export function loadGroups(quiet = false, retry = false): Promise<void> {
  const stamp = groupsStamp;
  const ask = ++groupsAsks;
  const asked = groupsHeard;
  const askedAt = marksNow();
  const login = lastLogin();
  const passed = () => stamp !== groupsStamp || ask < groupsShown;
  const wanting = () => stamp === groupsStamp && ask === groupsAsks && groupsShown < groupsNeeded;
  let late = false;
  if (!retry) groupsNeeded = ask;
  listsSince ??= Date.now();
  groupsAgain.asking();
  return new Promise((done) => {
    const limit = setTimeout(() => {
      late = true;
      if (wanting()) groupsAgain.missed(null);
      done();
    }, SLOW_MS);
    api
      .groups(groupsAgain.missing())
      .then((groups) => {
        if (passed()) return;
        if (login !== lastLogin() || !viewerSure()) {
          if (wanting() && !late) groupsAgain.missed(null);
          return;
        }
        const marked = groups.map((group) => withOwnMarks(group, askedAt));
        groupsShown = ask;
        groupsAskedAt = asked;
        if (ask >= groupsNeeded) groupsAgain.stop();
        if (store.get(groupsStatusAtom).startsWith(NOT_LOADED)) clearGroupsStatus();
        store.set(groupsAtom, heardSince(marked, asked));
        store.set(groupsLoadedAtom, true);
      })
      .catch((err: unknown) => {
        if (passed() || (late && mayRecover(err))) return;
        if (wanting() && !groupsAgain.missed(err)) groupsAgain.stop();
        if (quiet) return;
        store.set(groupsLoadedAtom, false);
        store.set(groupsStatusAtom, `${NOT_LOADED}${messageOf(err)}`);
      })
      .finally(() => {
        clearTimeout(limit);
        done();
      });
  });
}

function showServers(found: Explore, at: number) {
  serversAt = at;
  ownGroupsTold(found.yours.map((server) => server.name));
  hearOwedRoom([...found.yours, ...found.discover]);
  fetchedRank = new Map(found.yours.map((server, rank) => [server.name, rank]));
  store.set(myServersAtom, favoritesFirst(found.yours));
  store.set(
    publicServersAtom,
    found.discover.filter((server) => server.public !== false)
  );
  followGroups();
}

const serversAgain = askAgain(() => void loadServers(0, true), signedIn);
store.sub(viewerUnsureAtom, () => {
  if (!viewerSure()) return;
  serversAgain.returned();
  groupsAgain.returned();
});

export function loadServers(maxAgeMs = 0, retry = false): Promise<void> {
  if (maxAgeMs > 0) {
    if (serversAt > 0 && Date.now() - serversAt < maxAgeMs) return Promise.resolve();
    const held = freshExplore();
    if (held) {
      if (!askingServers) serversAgain.stop();
      showServers(held.found, held.at);
      return Promise.resolve();
    }
  }
  askingServers ??= askServers(retry);
  return askingServers;
}

function askServers(retry: boolean): Promise<void> {
  const stamp = serversStamp;
  const ask = ++serversAsks;
  const newest = () => stamp === serversStamp && ask === serversAsks;
  const wanting = () => newest() && serversLanded < serversNeeded;
  let late = false;
  if (!retry) serversNeeded = ask;
  serversAgain.asking();
  return new Promise((done) => {
    const over = () => {
      if (newest()) askingServers = null;
      done();
    };
    const slow = () => {
      if (late || !newest()) return;
      late = true;
      if (wanting()) serversAgain.missed(null);
      over();
    };
    askExplore(new Set([slow]))
      .then((found) => {
        if (stamp !== serversStamp || ask < serversLanded) return;
        if (!viewerSure()) {
          if (wanting() && !late) serversAgain.missed(null);
          return;
        }
        serversLanded = ask;
        if (ask >= serversNeeded) serversAgain.stop();
        showServers(found, Date.now());
      })
      .catch((err: unknown) => {
        if (!wanting() || (late && mayRecover(err))) return;
        if (store.get(myServersAtom) === undefined) store.set(myServersAtom, []);
        if (!serversAgain.missed(err)) serversAgain.stop();
      })
      .finally(over);
  });
}

function placed(list: Server[], group: Server): Server[] {
  const at = list.findIndex((one) => (one.created_at ?? 0) > (group.created_at ?? 0));
  return at < 0 ? [...list, group] : [...list.slice(0, at), group, ...list.slice(at)];
}

function dropServer(name: string, left: Server | null = null) {
  const others = <T extends { name: string }>(list: T[]): T[] => (list.some((g) => g.name === name) ? list.filter((g) => g.name !== name) : list);
  const mine = store.get(myServersAtom);
  if (mine) store.set(myServersAtom, others(mine));
  const shared = store.get(publicServersAtom);
  if (shared) store.set(publicServersAtom, others(shared));
  queryClient.setQueryData<Explore>(
    EXPLORE,
    (found) => found && { ...found, yours: others(found.yours), discover: left ? placed(others(found.discover), left) : others(found.discover) }
  );
  forgetOwn(name);
}

function leaveServer(name: string, told?: number) {
  const found = queryClient.getQueryData<Explore>(EXPLORE);
  const was = found && isOwnExplore(found) ? [...found.yours, ...found.discover].find((group) => group.name === name) : undefined;
  const members = told ?? (was ? was.members - Number(was.mine) : 0);
  const stays = was?.public === true && was.adult === false && members > 0;
  dropServer(name, stays ? { ...was, members, mine: false, owner: false, favorite: false, can_channels: false, joined_at: undefined, muted: undefined } : null);
}

export function leftServer(name: string) {
  groupWent(name);
  const found = queryClient.getQueryData<Explore>(EXPLORE);
  const inside = [store.get(myServersAtom), found?.yours, found?.discover].some((list) => list?.some((group) => group.name === name && group.mine));
  if (inside) leaveServer(name);
}

function remark(name: string, marks: Partial<Pick<Server, 'public' | 'adult'>>) {
  exploreEdited();
  const mark = (list: Server[]): Server[] => (list.some((group) => group.name === name) ? list.map((group) => (group.name === name ? { ...group, ...marks } : group)) : list);
  queryClient.setQueryData<Explore>(
    EXPLORE,
    (found) => found && { ...found, yours: mark(found.yours), discover: mark(found.discover).filter((group) => group.name !== name || mayDiscover(group)) }
  );
}

onEvents((event) => {
  const me = store.get(meAtom);
  if (event.type !== 'group' || !me) return;
  const gone = event.what === 'left' || event.what === 'banned';
  if (event.what === 'deleted') {
    exploreEdited();
    dropServer(event.group);
    hearGroup(event.group, 'deleted');
    groupWent(event.group);
  } else if ((gone || event.what === 'joined') && event.who === me) {
    exploreEdited();
    if (event.what === 'left') leaveServer(event.group, event.members);
    else if (gone) dropServer(event.group);
    hearGroup(event.group, gone ? 'left' : 'joined');
    if (gone) groupWent(event.group);
    void loadServers();
    void queryClient.invalidateQueries({ queryKey: EXPLORE });
  } else if (event.what === 'access') remark(event.group, { public: event.public });
  else if (event.what === 'adult') remark(event.group, { adult: event.adult });
});

onEvents((event) => {
  if (event.type !== 'group' || event.what !== 'channel_renamed' || !store.get(meAtom)) return;
  heldExplore = null;
  const { group, channel, name } = event;
  const mine = store.get(myServersAtom);
  if (mine?.some((s) => s.name === group && s.muted?.includes(channel)))
    store.set(
      myServersAtom,
      mine.map((s) => (s.name === group ? { ...s, muted: s.muted?.map((c) => (c === channel ? name : c)) } : s))
    );
  const stamp = serversStamp;
  void askingServers?.then(() => {
    if (stamp === serversStamp) void loadServers();
  });
});

const LISTS_OLD_MS = 3_000;
let linkWasOpen = false;
let linkReturns = 0;
onViewerChange(() => {
  linkReturns += 1;
});

async function catchUp(): Promise<void> {
  const turn = ++linkReturns;
  const asks = groupsAsks;
  const since = Date.now();
  exploreDoubted();
  serversAt = 0;
  await new Promise((done) => setTimeout(done, Math.random() * CHECK_SPREAD_MS));
  await untilViewerSure();
  if (turn !== linkReturns) return;
  void loadServers(SERVERS_FRESH_MS);
  void queryClient.invalidateQueries({ queryKey: EXPLORE, predicate: (kept) => kept.state.dataUpdatedAt < since }, { cancelRefetch: false });
  if (asks === groupsAsks) void loadGroups(true);
}

onEvents((event) => {
  if (event.type !== 'link' || event.phase !== 'open') return;
  const missedSome = linkWasOpen || (listsSince !== null && Date.now() - listsSince > LISTS_OLD_MS);
  if (missedSome && store.get(meAtom)) void catchUp();
  linkWasOpen = true;
});

export function loadMyServers(maxAgeMs = 0): Promise<void> {
  if (!store.get(meAtom)) {
    store.set(myServersAtom, []);
    return Promise.resolve();
  }
  return loadServers(maxAgeMs);
}

export function forgetMyServers() {
  serversStamp += 1;
  askingServers = null;
  serversAt = 0;
  serversAgain.stop();
  store.set(myServersAtom, undefined);
  store.set(publicServersAtom, undefined);
}

const unanswered =
  (name: string, doing: string, title?: string | null) =>
  (err: unknown): boolean => {
    if (statusOf(err) !== undefined && surelyNotDone(err)) return false;
    nameHeld(name, title);
    tellEnd(name, doing, undefined, err);
    return true;
  };

async function act(doing: string, call: () => Promise<unknown>, wearing: boolean, told: (err: unknown) => boolean = () => false): Promise<boolean> {
  const same = sameAccount();
  store.set(groupsBusyAtom, true);
  store.set(groupsStatusAtom, '');
  try {
    await call();
    if (!same()) return true;
    await loadGroups();
    void loadMyServers();
    if (wearing) {
      reconnectChat();
      void loadMyEmotes();
    }
    return true;
  } catch (err) {
    if (same() && !told(err)) store.set(groupsStatusAtom, `not ${doing}: ${messageOf(err)}`);
    return false;
  } finally {
    if (same()) store.set(groupsBusyAtom, false);
  }
}

export async function createGroup(group: NewGroup): Promise<Group | null> {
  let made = null as Group | null;
  const sending = sendKey('group', [store.get(meAtom), group], NO_DRAFT_KEPT_MS);
  const ok = await act(
    'made',
    async () => {
      made = await api.createGroup(group, sending.key);
    },
    true
  );
  if (ok) sending.sent();
  else sending.lost();
  return ok ? made : null;
}

export function setGroupListed(name: string, isPublic: boolean): Promise<boolean> {
  return act(isPublic ? 'public' : 'private', () => api.setGroupPublic(name, isPublic), false);
}

export async function joinGroup(name: string, title?: string | null): Promise<{ pending: boolean } | null> {
  const same = sameAccount();
  store.set(joinErrorAtom, '');
  let pending = false;
  let banned = false;
  let told = false;
  const ok = await act(
    'joined',
    async () => {
      try {
        pending = (await presses.join(name))?.pending === true;
      } catch (err) {
        if (!same() || !showIpBan(err, name, title)) throw err;
        banned = true;
      }
    },
    true,
    (err) => {
      told = unanswered(name, 'joined', title)(err);
      return told;
    }
  );
  if (!ok && !told && same()) store.set(joinErrorAtom, store.get(groupsStatusAtom));
  return ok && !banned ? { pending } : null;
}

export function leaveGroup(name: string): Promise<boolean> {
  return act(
    'left',
    async () => {
      const same = sameAccount();
      await presses.leave(name);
      if (same()) leftServer(name);
      void queryClient.invalidateQueries({ queryKey: ['trending'] });
    },
    true,
    unanswered(name, 'left')
  );
}

export function setPrimaryGroup(name: string, on: boolean): Promise<boolean> {
  return act(
    on ? 'set' : 'cleared',
    () => (on ? api.setPrimaryGroup(name) : api.clearPrimaryGroup(name)),
    true
  );
}

export function deleteGroup(name: string, mine: boolean): Promise<boolean> {
  return act('deleted', () => api.deleteGroup(name), mine);
}

export function clearGroupsStatus() {
  store.set(groupsStatusAtom, '');
}

onAccountLeft(() => {
  heldExplore = null;
  clearGroupsStatus();
  store.set(groupsBusyAtom, false);
  store.set(joinErrorAtom, '');
});
