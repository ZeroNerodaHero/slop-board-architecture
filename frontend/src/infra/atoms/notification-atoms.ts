import { atom } from 'jotai';

import { api, messageOf, type Notification, type NotifySettings, roomOf, statusOf } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { askSoon } from '@/infra/ask-soon';
import { asksChanged, asksChangedSoon, asksStale, asksWait, receivedAsksChangedSoon, sentAsksChangedSoon } from '@/infra/atoms/ask-atoms';
import { accountAtom, idOfThisLogin, meAtom, onViewerChange, refusedForMs, sameAccount, untilViewerSure, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { chatChannelAtom, chatCovered, chatShownAtom } from '@/infra/atoms/chat-atoms';
import { dmSheetAtom, newestFrom, onDmReadLost, readsAll, viewingDm } from '@/infra/atoms/dm-atoms';
import { awaitsLostPress, catchUpFollowing } from '@/infra/atoms/follow-atoms';
import { channelUid, onMissedRename, roomAtom, roomInDoubtAtom, roomOwedAtom } from '@/infra/atoms/room-atoms';
import { linkTookOver, onEvents } from '@/infra/events';
import type { GroupChange, NotificationKind, NotificationWords } from '@/infra/frames';
import { lookAgain } from '@/infra/lines-covered';
import { lastLogin } from '@/infra/login-mark';
import { PAGE } from '@/infra/page-account';
import { readPace } from '@/infra/read-pace';
import { store } from '@/infra/store';

export const KEEP = 30;

export const SAVE_WAIT_MS = 10_000;

const ALL_ON: NotifySettings = { follow: true, dm: true, chat: true, mention: true };

function inRoom(n: Pick<Notification, 'kind'>): boolean {
  return n.kind === 'chat' || n.kind === 'mention';
}

function withEveryKind(settings: Partial<NotifySettings>): NotifySettings {
  return { ...ALL_ON, ...settings };
}

export const notificationsAtom = atom<Notification[] | undefined>(undefined);
export const unreadNotificationsAtom = atom((get) => (get(notificationsAtom) ?? []).filter((n) => !n.read).length);
export const notificationsOpenAtom = atom(false);
export const notificationsSheetAtom = atom(false);
export const notificationsOverAtom = atom<string | null>(null);
export const notifySettingsAtom = atom<NotifySettings>(ALL_ON);
export const notifySettingsLoadedAtom = atom(false);
export const notifySettingsNoteAtom = atom('');
export const notificationsFailedAtom = atom(false);

let asking: { me: string; promise: Promise<void>; crossed: boolean; again: boolean; reads: ((n: Notification) => boolean)[]; drops: ((n: Notification) => boolean)[] } | null = null;

let settingsGen = 0;

let savedSettings = ALL_ON;

let unsaved = new Map<NotificationKind, boolean>();

let saving = false;

let pending: Notification[] = [];

let readTo = 0;

let removedDuring = new Set<number>();

let goneIds = new Set<number>();

const newestAtNotice = new Map<string, number>();

const WHOLE_LIST = '/';

const bellSoon = askSoon(askAfresh);
onDmReadLost(() => bellSoon.unsure(WHOLE_LIST));

const listAgain = askAgain(
  () => void askNotifications(),
  () => !!store.get(meAtom) && viewerSure()
);
onViewerChange(listAgain.stop);
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) listAgain.returned();
});

export function loadNotifications(): Promise<void> {
  const me = store.get(meAtom);
  if (!me) {
    store.set(notificationsAtom, []);
    return Promise.resolve();
  }
  store.set(notificationsFailedAtom, false);
  return asking?.me === me ? asking.promise : askNotifications();
}

function askNotifications(): Promise<void> {
  const me = store.get(meAtom);
  if (!me) return Promise.resolve();
  const asked = settingsGen;
  const login = lastLogin();
  const again = listAgain.missing();
  listAgain.asking();
  const promise: Promise<void> = api
    .notifications(undefined, again)
    .then(({ settings, items, asks_wait }) => {
      if (store.get(meAtom) !== me) return;
      if (asking?.promise !== promise) return;
      if (login !== lastLogin() || !viewerSure()) {
        listAgain.missed(null);
        return;
      }
      if (asking.crossed || asking.reads.some((hit) => items.some(hit))) return askOnceMore();
      if (asked === settingsGen) {
        savedSettings = withEveryKind(settings);
        showSettings();
        store.set(notifySettingsLoadedAtom, true);
      }
      const remembered = pending;
      const removed = removedDuring;
      const { drops } = asking;
      pending = [];
      removedDuring = new Set();
      const had = store.get(notificationsAtom);
      const list = foldIn(items.map(sealedRow), remembered).filter((n) => !removed.has(n.id) && !drops.some((hit) => hit(n)));
      store.set(notificationsAtom, list);
      store.set(notificationsFailedAtom, false);
      listAgain.stop();
      if (had && list.some((n) => n.kind === 'friend_ask' && !had.some((h) => h.id === n.id))) asksChanged();
      else if (asks_wait) asksWait();
      readViewed();
      if (asking.again) return askOnceMore();
    })
    .catch((err: unknown) => {
      if (asking?.promise !== promise || store.get(meAtom) !== me) return;
      if (asking.again) return askOnceMore();
      store.set(notificationsFailedAtom, true);
      if (!listAgain.missed(err)) listAgain.stop();
    })
    .finally(() => {
      if (asking?.promise !== promise) return;
      asking = null;
      pending = [];
    });
  asking = { me, promise, crossed: false, again: false, reads: [], drops: [] };
  return promise;
}

function askOnceMore(): Promise<void> {
  asking = null;
  return askNotifications();
}

function askAfresh() {
  const me = store.get(meAtom);
  if (!me) return;
  if (asking?.me === me) asking.again = true;
  else if (linkWasOpen || store.get(notificationsAtom) || store.get(notificationsFailedAtom)) void loadNotifications();
}

export function forgetNotifications() {
  asking = null;
  listAgain.stop();
  roomReads.forget();
  stopRoomAgain();
  pending = [];
  readTo = 0;
  removedDuring = new Set();
  goneIds = new Set();
  newestAtNotice.clear();
  bellSoon.stop();
  forgetUnsaved();
  savedSettings = ALL_ON;
  store.set(notificationsAtom, undefined);
  store.set(notificationsOpenAtom, false);
  store.set(notifySettingsAtom, ALL_ON);
  store.set(notifySettingsLoadedAtom, false);
  store.set(notifySettingsNoteAtom, '');
  store.set(notificationsFailedAtom, false);
}

export function closeNotifications() {
  store.set(notificationsOpenAtom, false);
}

export function toggleNotifications() {
  store.set(notificationsOpenAtom, !store.get(notificationsOpenAtom));
}

export function openNotificationsOver(opener: string) {
  store.set(notificationsOverAtom, opener);
  store.set(notificationsOpenAtom, true);
}

let readHeld = false;

store.sub(notificationsOpenAtom, () => {
  if (store.get(notificationsOpenAtom)) return;
  readHeld = false;
  store.set(notificationsOverAtom, null);
});

export function markNotificationsRead() {
  if (readHeld) return;
  const list = store.get(notificationsAtom);
  const newest = list?.[0];
  if (!list || !newest || !list.some((n) => !n.read)) return;
  const unreadIds = new Set(list.filter((n) => !n.read).map((n) => n.id));
  store.set(
    notificationsAtom,
    list.map((n) => (n.read ? n : { ...n, read: true }))
  );
  api.readNotifications(newest.id).catch(() => {
    const current = store.get(notificationsAtom);
    if (!current || !current.some((n) => unreadIds.has(n.id))) return;
    if (store.get(notificationsOpenAtom)) readHeld = true;
    store.set(
      notificationsAtom,
      current.map((n) => (unreadIds.has(n.id) ? { ...n, read: false } : n))
    );
    bellSoon.unsure(WHOLE_LIST);
  });
}

function dropRow(id: number): boolean {
  if (asking) removedDuring.add(id);
  pending = pending.filter((n) => n.id !== id);
  const list = store.get(notificationsAtom);
  if (!list?.some((n) => n.id === id)) return false;
  store.set(
    notificationsAtom,
    list.filter((n) => n.id !== id)
  );
  return true;
}

export function dropFriendAskRows(request: string) {
  for (const n of store.get(notificationsAtom) ?? []) if (n.kind === 'friend_ask' && n.text === request) dropRow(n.id);
}

export function dismissNotification(id: number) {
  const me = store.get(meAtom);
  const row = store.get(notificationsAtom)?.find((n) => n.id === id);
  if (!me || !row || !dropRow(id)) return;
  api.dismissNotification(id).catch((err) => {
    if (statusOf(err) === 404) return;
    if (store.get(meAtom) !== me) return;
    removedDuring.delete(id);
    const current = store.get(notificationsAtom);
    if (!current || current.some((n) => n.id === id)) return;
    store.set(notificationsAtom, clipped([...current, row].toSorted((a, b) => b.id - a.id)));
  });
}

function withUnsaved(settings: NotifySettings): NotifySettings {
  return { ...settings, ...Object.fromEntries(unsaved) };
}

function showSettings() {
  store.set(notifySettingsAtom, withUnsaved(savedSettings));
}

function forgetUnsaved() {
  settingsGen += 1;
  unsaved = new Map();
  saving = false;
}

onViewerChange(forgetUnsaved);

function settleUnsaved(sent: ReadonlyMap<NotificationKind, boolean>): boolean {
  const settled = [...sent].filter(([kind, on]) => unsaved.get(kind) === on);
  for (const [kind] of settled) unsaved.delete(kind);
  settingsGen += 1;
  return settled.length > 0;
}

export function whyNotSaved(err: unknown): string {
  return err instanceof DOMException ? 'could not reach the server' : messageOf(err);
}

async function saveUnsaved(): Promise<void> {
  const mine = unsaved;
  while (mine.size > 0) {
    await untilViewerSure();
    if (unsaved !== mine) return;
    let sent = new Map(mine);
    try {
      const { settings } = await api.notifications(SAVE_WAIT_MS);
      if (unsaved !== mine) return;
      if (!viewerSure()) continue;
      sent = new Map(mine);
      const saved = await api.saveNotifySettings(withUnsaved(withEveryKind(settings)), SAVE_WAIT_MS);
      if (unsaved !== mine) return;
      savedSettings = withEveryKind(saved);
      settleUnsaved(sent);
    } catch (err) {
      if (unsaved !== mine) return;
      if (settleUnsaved(sent)) store.set(notifySettingsNoteAtom, `not saved: ${whyNotSaved(err)}`);
    }
    showSettings();
  }
  saving = false;
}

export async function setNotifySetting(kind: NotificationKind, on: boolean): Promise<void> {
  if (!store.get(notifySettingsLoadedAtom)) return;
  settingsGen += 1;
  unsaved.set(kind, on);
  showSettings();
  store.set(notifySettingsNoteAtom, '');
  if (saving) return;
  saving = true;
  await saveUnsaved();
}

export function clearNotifySettingsNote() {
  store.set(notifySettingsNoteAtom, '');
}

function viewedRoom(): { server: string; channel: string } | null {
  const room = store.get(roomAtom);
  const channel = store.get(chatChannelAtom);
  if (!room || !channel || store.get(chatShownAtom) !== room.name || store.get(dmSheetAtom) || document.visibilityState !== 'visible' || store.get(roomOwedAtom)) return null;
  return { server: room.name, channel };
}

function viewingRoom(n: Pick<Notification, 'kind' | 'channel'>): boolean {
  const viewed = viewedRoom();
  return viewed !== null && inRoom(n) && n.channel === `${viewed.server}/${viewed.channel}` && !chatCovered();
}

const readOnceUncovered = lookAgain(readViewed);

interface RoomRead {
  upTo: number;
  ids: Set<number>;
  uid?: string;
}

const both = (older: RoomRead, newer: RoomRead): RoomRead =>
  older.uid && newer.uid && older.uid !== newer.uid ? newer : { upTo: Math.max(older.upTo, newer.upTo), ids: new Set([...older.ids, ...newer.ids]), uid: newer.uid ?? older.uid };
const roomReads = readPace<RoomRead>(sendRoomRead, both);
interface RoomGoing {
  room: string;
  read: RoomRead;
  lost: boolean;
}

const roomGoing = new Map<string, RoomGoing>();
let roomTried: RoomGoing | null = null;
const roomAgain = askAgain(
  () => {
    if (roomTried) roomReads.markNow(roomTried.room, roomTried.read);
  },
  () => viewerSure() && !!roomTried?.lost && roomTried.room === shownRoom()
);
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) roomAgain.returned();
});

function stopRoomAgain() {
  roomTried = null;
  roomAgain.stop();
}
store.sub(accountAtom, () => {
  roomGoing.clear();
  stopRoomAgain();
});

function shownRoom(): string | null {
  const viewed = viewedRoom();
  return viewed && `${viewed.server}/${viewed.channel}`;
}

let doubted: { room: string; ids: number[] }[] = [];
let namesMoved = false;
store.sub(accountAtom, () => {
  doubted = [];
});

function endDoubt() {
  const held = doubted;
  doubted = [];
  if (!namesMoved) return held.forEach(({ room, ids }) => markRoomRead(room, ids));
  unreadAgain(new Set(held.flatMap(({ ids }) => ids)));
  readViewed();
}

function markRoomRead(room: string, ids: number[]) {
  if (store.get(roomInDoubtAtom)) return void doubted.push({ room, ids });
  const { server, channel } = roomOf({ kind: 'chat', channel: room })!;
  roomReads.mark(room, { upTo: Math.max(...ids), ids: new Set(ids), uid: channelUid(server, channel) });
}

function sendRoomRead(room: string, mark: RoomRead): Promise<void> {
  const going = roomGoing.get(room) ?? { room, read: mark, lost: false };
  const read = both(going.read, mark);
  going.read = read;
  going.lost = false;
  roomGoing.set(room, going);
  if (room === shownRoom()) tryRoom(going);
  if (roomTried === going) roomAgain.asking();
  const same = sameAccount();
  const { server, channel } = roomOf({ kind: 'chat', channel: room })!;
  return api.readChannel(server, channel, read.upTo, read.uid).then(
    () => {
      if (!same()) return;
      if (going.read !== read) {
        for (const id of read.ids) going.read.ids.delete(id);
        return;
      }
      roomGoing.delete(going.room);
      if (roomTried === going) stopRoomAgain();
    },
    (err: unknown) => {
      if (!same()) return;
      roomReads.hold(going.room, refusedForMs(err));
      if (going.read !== read) return;
      if (shownRoom() === going.room) {
        tryRoom(going);
        going.lost = roomAgain.missed(err);
        if (going.lost) return;
      }
      if (roomTried === going) stopRoomAgain();
      giveBack(going);
    }
  );
}

function tryRoom(going: RoomGoing) {
  if (roomTried === going) return;
  leaveTriedRoom();
  stopRoomAgain();
  roomTried = going;
}

function leaveTriedRoom() {
  const left = roomTried;
  if (!left || left.room === shownRoom()) return;
  stopRoomAgain();
  if (left.lost) giveBack(left);
}

function giveBack({ room, read }: RoomGoing) {
  if (roomReads.left(room)) return;
  roomGoing.delete(room);
  if (unreadAgain(read.ids) && room !== shownRoom()) bellSoon.unsure(room);
}

function unreadAgain(ids: ReadonlySet<number>): boolean {
  const list = store.get(notificationsAtom);
  if (!list?.some((n) => ids.has(n.id))) return false;
  store.set(
    notificationsAtom,
    list.map((n) => (ids.has(n.id) && !overtaken(list, n) ? { ...n, read: false } : n))
  );
  return true;
}

function leaveOtherRooms() {
  roomReads.flush(shownRoom());
  leaveTriedRoom();
}

function roomChanged() {
  queueMicrotask(leaveOtherRooms);
}

function readChannelNotifications(server: string, channel: string) {
  if (!store.get(meAtom)) return;
  const list = store.get(notificationsAtom);
  const room = `${server}/${channel}`;
  const hit = (n: Notification) => inRoom(n) && n.channel === room && !n.read;
  if (!list?.some(hit)) return;
  if (chatCovered()) {
    readOnceUncovered();
    return;
  }
  const ids = new Set(list.filter(hit).map((n) => n.id));
  store.set(
    notificationsAtom,
    list.map((n) => (ids.has(n.id) ? { ...n, read: true } : n))
  );
  markRoomRead(room, [...ids]);
}

function readViewed() {
  const viewed = viewedRoom();
  if (viewed) readChannelNotifications(viewed.server, viewed.channel);
}

function withRenamed(list: Notification[], from: string, to: string): Notification[] {
  const hit = (n: Notification) => inRoom(n) && n.channel === from;
  if (!list.some(hit)) return list;
  return list.flatMap((n) => {
    if (!hit(n)) return [n];
    const moved = { ...n, channel: to };
    return !n.read && overtaken(list, moved) ? [] : [moved];
  });
}

function moveRoomReads(from: string, to: string) {
  doubted = doubted.map((one) => (one.room === from ? { ...one, room: to } : one));
  roomReads.move(from, to);
  const going = roomGoing.get(from);
  if (!going) return;
  roomGoing.delete(from);
  going.room = to;
  roomGoing.set(to, going);
}

function channelRenamed(from: string, to: string) {
  if (asking) asking.crossed = true;
  moveRoomReads(from, to);
  pending = withRenamed(pending, from, to);
  const list = store.get(notificationsAtom);
  if (list) store.set(notificationsAtom, withRenamed(list, from, to));
  readViewed();
}

function changesWhatIsSeen(event: GroupChange & { group: string }): boolean {
  switch (event.what) {
    case 'joined':
    case 'left':
    case 'banned':
    case 'held':
    case 'unheld':
    case 'owner':
      return event.who === store.get(meAtom);
    case 'role':
      if (event.channels_changed === false) return false;
      break;
    case 'access':
    case 'unrole':
    case 'seers':
      break;
    default:
      return false;
  }
  return !!asking || !!store.get(notificationsAtom)?.some((n) => inRoom(n) && n.channel?.startsWith(`${event.group}/`));
}

function groupChanged(event: GroupChange & { group: string }) {
  if (!store.get(meAtom) || !changesWhatIsSeen(event)) return;
  if (asking) asking.crossed = true;
  else void loadNotifications();
}

for (const changed of [chatChannelAtom, chatShownAtom, dmSheetAtom]) {
  store.sub(changed, roomChanged);
  store.sub(changed, readViewed);
}
store.sub(roomAtom, roomChanged);
onMissedRename((server, from, to) => {
  namesMoved = true;
  moveRoomReads(`${server}/${from}`, `${server}/${to}`);
});
store.sub(roomInDoubtAtom, () => {
  if (store.get(roomInDoubtAtom)) namesMoved = false;
  else endDoubt();
});
store.sub(roomOwedAtom, readViewed);

let entered = '';
store.sub(roomAtom, () => {
  const room = store.get(roomAtom);
  const was = entered;
  entered = room?.name ?? '';
  if (!room || room.name === was || !store.get(meAtom)) return;
  const known = new Set((room.channels ?? []).map((c) => `${room.name}/${c.name}`));
  const astray = (n: Notification) => inRoom(n) && !n.read && !!n.channel?.startsWith(`${room.name}/`) && !known.has(n.channel);
  if (store.get(notificationsAtom)?.some(astray)) void loadNotifications();
});

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    readViewed();
  });
}

function followsChanged() {
  void catchUpFollowing();
  sentAsksChangedSoon();
}

let linkName: string | null | undefined;
let unplaced = false;

function forThisLogin(frame: { to?: string; to_id?: string }): boolean {
  const id = idOfThisLogin();
  if (id && frame.to_id) return frame.to_id === id;
  const to = frame.to ?? linkName;
  return to === undefined || to === store.get(meAtom);
}

function linkIs(name: string | null) {
  linkName = name;
  if (!name || name !== store.get(meAtom)) return;
  if (unplaced || linkTookOver()) askAfresh();
  if (unplaced) followsChanged();
  unplaced = false;
}

function arrived(frame: { to?: string; to_id?: string; id: number } & NotificationWords) {
  if (!store.get(meAtom)) return;
  if (!forThisLogin(frame)) {
    if (!frame.to) unplaced = true;
    return;
  }
  if (frame.kind === 'friend_ask') asksChanged();
  if (frame.kind === 'follow') followsChanged();
  const row = rowOf(frame);
  if (goneIds.has(row.id)) {
    dropWhere(replacedBy(row));
    return;
  }
  const list = store.get(notificationsAtom);
  if (row.kind === 'dm') newestAtNotice.set(row.actor || row.name, newestFrom(row.name));
  if (row.read && row.channel && roomOf(row)) markRoomRead(row.channel, [row.id]);
  if (list === undefined) {
    if (asking && !pending.some((n) => n.id === row.id)) pending.push(row);
    return;
  }
  if (list.some((n) => n.id === row.id)) return;
  if (asking && !pending.some((n) => n.id === row.id)) pending.push(row);
  if (overtaken(list, row)) return;
  store.set(notificationsAtom, place(list, row));
  if (store.get(notificationsOpenAtom) && store.get(notificationsSheetAtom)) markNotificationsRead();
  if (!row.read) readViewed();
}

export const SEALED_NOTE = 'new private message';

function sealedRow(n: Notification): Notification {
  return n.sealed ? { ...n, text: SEALED_NOTE } : n;
}

function rowOf(frame: { id: number } & NotificationWords): Notification {
  const channel = frame.channel ?? null;
  if (frame.sealed) return sealedRow({ ...rowOf({ ...frame, sealed: false }), sealed: true });
  return {
    id: frame.id,
    kind: frame.kind,
    name: frame.name,
    actor: frame.actor || '',
    verified: frame.verified,
    avatar: frame.avatar,
    at: frame.at,
    read: (frame.kind === 'dm' && viewingDm(frame.name)) || viewingRoom({ kind: frame.kind, channel }),
    text: frame.text,
    session: frame.session,
    channel
  };
}

function sameThread(row: Notification): (n: Notification) => boolean {
  if (row.kind === 'dm') return (n) => n.kind === 'dm' && (row.actor ? n.actor === row.actor : n.name === row.name);
  if (inRoom(row) && row.channel) return (n) => n.kind === row.kind && n.channel === row.channel;
  return () => false;
}

function overtaken(list: readonly Notification[], row: Notification): boolean {
  const same = sameThread(row);
  return list.some((n) => n.id > row.id && same(n));
}

function replacedBy(row: Notification): (n: Notification) => boolean {
  const same = sameThread(row);
  return (n) => !n.read && n.id < row.id && same(n);
}

function clipped(rows: Notification[]): Notification[] {
  if (rows.length <= KEEP) return rows;
  const list = rows.toSorted((a, b) => b.id - a.id);
  const stays = (n: Notification) => !n.read || n === list[0];
  const kept = new Set([...list.filter(stays), ...list.filter((n) => !stays(n))].slice(0, KEEP));
  return list.filter((n) => kept.has(n));
}

function place(list: Notification[], row: Notification): Notification[] {
  if (list.some((n) => n.id === row.id)) return list;
  const actor = row.actor;
  let rest = list;
  if (actor) rest = rest.map((n) => (n.actor === actor && n.name !== row.name ? { ...n, name: row.name } : n));
  const same = sameThread(row);
  rest = rest.filter((n) => n.read || !same(n));
  return clipped([row, ...rest]);
}

function foldIn(snapshot: Notification[], remembered: readonly Notification[]): Notification[] {
  let list = clipped(snapshot);
  for (const row of remembered) {
    if (!overtaken(list, row)) list = place(list, row);
  }
  if (readTo && list.some((n) => n.id <= readTo && !n.read)) {
    list = list.map((n) => (n.id <= readTo && !n.read ? { ...n, read: true } : n));
  }
  return list;
}

function readElsewhere(frame: { name: string; id: number }) {
  if (frame.name !== store.get(meAtom)) return;
  if (asking) readTo = Math.max(readTo, frame.id);
  const list = store.get(notificationsAtom);
  if (!list?.some((n) => n.id <= frame.id && !n.read)) return;
  store.set(
    notificationsAtom,
    list.map((n) => (n.id <= frame.id && !n.read ? { ...n, read: true } : n))
  );
}

function removedElsewhere(frame: { name: string; id: number }) {
  if (frame.name !== store.get(meAtom)) return;
  const row = [...pending, ...(store.get(notificationsAtom) ?? [])].find((n) => n.id === frame.id);
  if (row?.kind === 'friend_ask') asksChangedSoon();
  else asksStale();
  goneIds.add(frame.id);
  dropRow(frame.id);
}

function backElsewhere(frame: { name: string; id: number; row?: NotificationWords }) {
  if (frame.name !== store.get(meAtom)) return;
  goneIds.delete(frame.id);
  const list = store.get(notificationsAtom);
  const had = list?.find((n) => n.id === frame.id);
  if (!list || !had || !frame.row || asking) {
    askAfresh();
    return;
  }
  const row = { ...rowOf({ ...frame.row, id: frame.id }), read: had.read };
  store.set(
    notificationsAtom,
    list.map((n) => (n.id === row.id ? row : n))
  );
  if (!row.read) readViewed();
}

function readWhere(hit: (n: Notification) => boolean) {
  asking?.reads.push(hit);
  const mark = (list: Notification[]) => (list.some(hit) ? list.map((n) => (hit(n) ? { ...n, read: true } : n)) : list);
  pending = mark(pending);
  const list = store.get(notificationsAtom);
  if (list) store.set(notificationsAtom, mark(list));
}

function dropWhere(hit: (n: Notification) => boolean) {
  asking?.drops.push(hit);
  pending = pending.filter((n) => !hit(n));
  const list = store.get(notificationsAtom);
  if (!list?.some(hit)) return;
  store.set(
    notificationsAtom,
    list.filter((n) => !hit(n))
  );
}

function dmReadElsewhere(frame: { name: string; peer: string; peer_id?: string; id: number }) {
  if (frame.name !== store.get(meAtom)) return;
  const who = frame.peer_id || frame.peer;
  const theirs = (n: Notification) => n.kind === 'dm' && !n.read && (frame.peer_id ? n.actor : n.name) === who;
  const all = readsAll(frame.peer, frame.id);
  const heard = newestFrom(frame.peer) > (newestAtNotice.get(who) ?? -1);
  if (all && heard) readWhere(theirs);
  if (all !== false && !(all && heard) && (asking || store.get(notificationsAtom)?.some(theirs))) bellSoon.unsure(who);
  else bellSoon.sure(who);
}

function chatReadElsewhere(frame: { name: string; channel: string; id?: number }) {
  if (frame.name !== store.get(meAtom)) return;
  const upTo = frame.id ?? Infinity;
  roomReads.heard(frame.channel, (first) => upTo >= first.upTo);
  readWhere((n) => inRoom(n) && !n.read && n.channel === frame.channel && n.id <= upTo);
}

let linkWasOpen = false;
onEvents((event) => {
  if (event.type === 'notification') arrived(event);
  else if (event.type === 'me') linkIs(event.name);
  else if (event.type === 'renamed') {
    if (event.name === linkName) linkName = event.to;
  } else if (event.type === 'notify_read') readElsewhere(event);
  else if (event.type === 'notify_removed') removedElsewhere(event);
  else if (event.type === 'notify_back') backElsewhere(event);
  else if (event.type === 'follows_changed') {
    if ((event.by !== PAGE || awaitsLostPress()) && forThisLogin(event)) followsChanged();
  } else if (event.type === 'asks_changed') {
    if (forThisLogin(event)) asksChangedSoon();
  } else if (event.type === 'dm_read') dmReadElsewhere(event);
  else if (event.type === 'chat_read') chatReadElsewhere(event);
  else if (event.type === 'group') {
    if (event.what === 'channel_renamed') channelRenamed(`${event.group}/${event.channel}`, `${event.group}/${event.name}`);
    else groupChanged(event);
  } else if (event.type === 'link') {
    if (event.phase !== 'open') return;
    if (linkWasOpen) receivedAsksChangedSoon();
    askAfresh();
    linkWasOpen = true;
  }
});
