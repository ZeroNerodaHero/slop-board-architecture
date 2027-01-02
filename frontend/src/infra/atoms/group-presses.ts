import { api, type Channel, type ChannelKind, type GroupBan, type GroupRole, type GroupRoom, type GroupTimeout, isVoice, type Page, type PageAsk, partsLeft, type RoleBody, refusedForSure, type SavedChannel, type SaveTurn, statusOf } from '@/infra/api';
import { NoAnswer } from '@/infra/ask-beside';
import { meAtom, onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { serverChat } from '@/infra/atoms/chat-atoms';
import { deleteChannel, editChannel, hearChannelName, reloadRoom, roomAtom, setChannelOrder, timesNameHeard } from '@/infra/atoms/room-atoms';
import { pressedNow, pressedOn } from '@/infra/in-turn';
import { isIpBanned } from '@/infra/ip-ban';
import { voiceSeatOf } from '@/infra/mod-powers';
import { isRepeat, foundStored, mayStillLand, storedSince, unlessCut, unlessOvertaken } from '@/infra/own-saves';
import { DONE, kept, looked, press, surelyNotDone } from '@/infra/press';
import type { WrapWire } from '@/infra/shield/group-check';
import { groupApi, type GroupInvite } from '@/infra/shield/group-api';
import { clockGap } from '@/infra/server-clock';
import { store } from '@/infra/store';
import { undone } from '@/infra/unsaved';

type Words = Pick<Channel, 'name' | 'about'>;
type Found<T> = (room: GroupRoom) => T | null;

const LONGEST_PAGE = 100;
const INVITES_LISTED = 100;
const TIMEOUT_SLACK_SECS = 2;
const CLOCKS_APART_SECS = 10;
const INVITE_SLACK_MS = 60_000;
const SHARE_KEEP_MS = 24 * 3600_000;
const ASK_TO_JOIN = 'ask to join';

const roomHere = (server: string): GroupRoom | null => {
  const room = store.get(roomAtom);
  return room?.name === server ? room : null;
};

async function shown<T>(server: string, look: Promise<T | null>): Promise<T | null> {
  const done = await look;
  if (done !== null && roomHere(server)) void reloadRoom();
  return done;
}

const inRoom =
  <T>(server: string, find: Found<T>, read = find) =>
  async (): Promise<T | null> => {
    const here = roomHere(server);
    const seen = here && find(here);
    return seen ?? shown(server, looked(() => api.group(server, 1)).then(read));
  };

export const channelTitle = (name: string, channel?: Pick<Channel, 'kind'>) => `${channel && isVoice(channel) ? '' : '#'}${name}`;

type Edited = Pick<Channel, 'uid' | 'name'>;

const editedOf = (room: GroupRoom, now: Edited, edit: Partial<Words>) => room.channels?.find((channel) => (now.uid ? channel.uid === now.uid : [edit.name, now.name].includes(channel.name)));
const lacks = (channel: Channel | undefined, words: Partial<Words>, of: (keyof Words)[]) => of.filter((field) => channel?.[field] !== words[field]);

export function showsAny(server: string, now: Edited, edit: Partial<Words>): boolean {
  const here = roomHere(server);
  const fields = Object.keys(edit) as (keyof Words)[];
  return here !== null && lacks(editedOf(here, now, edit), edit, fields).length < fields.length;
}

const whether = (server: string, is: (room: GroupRoom) => boolean) => inRoom(server, (room) => (is(room) ? DONE : null));

const isMember = (server: string, name: string): Promise<boolean> =>
  looked(() => api.groupMember(server, name)).then(
    () => true,
    (err: unknown) => {
      if (statusOf(err) === 404) return false;
      throw err;
    }
  );

const listed =
  <T, R>(server: string, ask: () => Promise<Page<T>>, is: (item: T) => boolean, done: (item: T | undefined) => R | null) =>
  () =>
    shown(
      server,
      looked(ask).then(({ items, next_cursor }) => {
        const item = items.find(is);
        if (!item && next_cursor) throw new NoAnswer();
        return done(item);
      })
    );

const named = (name: string) => (item: { name: string }) => item.name === name;

const unspaced = (words: string): string => words.replace(/\s/g, '');

const orUnknown = (is: boolean): boolean => {
  if (!is) throw new NoAnswer();
  return is;
};

const inBans = (server: string, name: string, done: (ban: GroupBan | undefined) => boolean) =>
  listed(
    server,
    () => api.groupBans(server, { q: name, limit: LONGEST_PAGE }),
    named(name),
    (ban) => kept(done(ban))
  );

export interface Walk {
  at: string | null;
}

async function found<T extends { name: string }>(list: (ask: PageAsk) => Promise<Page<T>>, name: string, walk: Walk, goesOn: () => boolean): Promise<T | 'none' | 'not known'> {
  do {
    const { items, next_cursor } = await looked(() => list({ q: name, limit: LONGEST_PAGE, cursor: walk.at }));
    const item = items.find(named(name));
    if (item || next_cursor === null) return item ?? 'none';
    walk.at = next_cursor;
  } while (goesOn() && document.visibilityState === 'visible');
  return 'not known';
}

export const lookAtBan = (server: string, name: string, walk: Walk, goesOn: () => boolean) => found((ask) => api.groupBans(server, ask), name, walk, goesOn);
export const lookAtTimeout = (server: string, name: string, walk: Walk, goesOn: () => boolean) => found((ask) => api.groupTimeouts(server, ask), name, walk, goesOn);

const inTimeouts = (server: string, name: string, done: (timeout: GroupTimeout | undefined) => boolean) =>
  listed(
    server,
    () => api.groupTimeouts(server, { q: name, limit: LONGEST_PAGE }),
    named(name),
    (timeout) => kept(done(timeout))
  );

const sinceOnServer = (asked: number): { from: number; to: number } => {
  const gap = clockGap();
  if (!gap) throw new NoAnswer();
  return { from: (asked - gap.most) / 1000 - TIMEOUT_SLACK_SECS, to: (Date.now() - gap.least) / 1000 + TIMEOUT_SLACK_SECS };
};

export const asMe = async (server: string): Promise<GroupRoom> => {
  const room = await looked(() => api.group(server, 1));
  if (room.told && room.told.to !== store.get(meAtom)) throw new NoAnswer();
  return room;
};

const orDeleted = async (reading: Promise<GroupRoom>): Promise<GroupRoom | null> => {
  try {
    return await reading;
  } catch (err) {
    if (statusOf(err) === 404) return null;
    throw err;
  }
};

const outside =
  (server: string, is: (room: GroupRoom) => boolean = () => true) =>
  async (): Promise<object | null> => {
    const gone = (room: GroupRoom | null) => room === null || (!room.mine && is(room));
    const here = roomHere(server);
    return kept((here !== null && gone(here)) || gone(await orDeleted(asMe(server))));
  };

const inside =
  (server: string, asks = true) =>
  async (): Promise<{ pending: boolean } | null> => {
    const membership = (room: GroupRoom) => (room.mine || (asks && room.join?.pending) ? { pending: !room.mine } : null);
    const here = roomHere(server);
    return (here && membership(here)) ?? membership(await asMe(server));
  };

const unheardInvites = new Set<string>();
onAccountLeft(() => unheardInvites.clear());

const reusableShare = (invite: GroupInvite): boolean =>
  invite.created_by === store.get(meAtom) &&
  !invite.revoked &&
  !invite.auto_approve &&
  (invite.max_uses === null || invite.uses < invite.max_uses) &&
  (invite.expires_at ?? 0) > Date.now() + SHARE_KEEP_MS;

export const shareRefusal = (err: unknown): string => (surelyNotDone(err) ? `link not made: ${undone('made', undefined, err).whys[0]}` : 'link not shown: open the window again');

const alike = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => b.includes(one));

const inOrder = (order: readonly string[], channels: readonly Channel[]): boolean => {
  const names = channels.map((channel) => channel.name);
  const wanted = order.filter((name) => names.includes(name));
  return names.filter((name) => wanted.includes(name)).every((name, i) => name === wanted[i]);
};

const roleOf = (server: string, id: string): string => {
  const name = roomHere(server)?.roles.find((role) => role.id === id)?.name;
  return name ? `role ${name}` : 'role';
};

const timeoutOf = (server: string, name: string): number | null => roomHere(server)?.roster?.find(named(name))?.timeout ?? null;

export const presses = {
  join: (server: string) =>
    press<{ pending?: boolean } | null>({
      at: [server, 'membership'],
      wants: 'join',
      doing: 'joined',
      tries: roomHere(server)?.join ? ASK_TO_JOIN : undefined,
      drawnLate: true,
      send: () => api.joinGroup(server),
      look: inside(server)
    }),
  joinByCode: (server: string, code: string, letsIn: boolean) => {
    const invite = JSON.stringify([store.get(meAtom), code]);
    const look = inside(server, !letsIn);
    return press<{ pending?: boolean }>({
      at: [server, 'membership'],
      wants: ['join', code],
      doing: 'joined',
      tries: letsIn ? undefined : ASK_TO_JOIN,
      drawnLate: true,
      send: async () => {
        const same = sameAccount();
        try {
          return await groupApi.joinByCode(code);
        } catch (err) {
          if (!same()) throw err;
          if (!refusedForSure(err)) unheardInvites.add(invite);
          else if (unheardInvites.has(invite) && !isIpBanned(err)) {
            const done = await look().catch(() => null);
            if (same() && done) return done;
          }
          throw err;
        }
      },
      look
    });
  },
  cancelJoin: (server: string) =>
    press<object | null>({
      at: [server, 'membership'],
      wants: 'cancel',
      doing: 'cancelled',
      tries: 'cancel ask',
      drawnLate: true,
      send: () => groupApi.cancel(server),
      look: outside(server, (room) => !room.join?.pending)
    }),
  leave: (server: string) => press<object | null>({ at: [server, 'membership'], wants: 'leave', doing: 'left', drawnLate: true, send: () => api.leaveGroup(server), look: outside(server) }),
  shareInvite: (server: string) =>
    press<GroupInvite>({
      at: [server, 'share invite'],
      doing: 'made',
      send: () => groupApi.shareInvite(server),
      look: async () => {
        if (!roomHere(server)?.shield?.keeper) throw new NoAnswer();
        const invites = await looked(() => groupApi.invites(server));
        const made = invites.find(reusableShare);
        if (!made && invites.length >= INVITES_LISTED) throw new NoAnswer();
        return made ?? null;
      }
    }),
  setPublic: (server: string, isPublic: boolean) =>
    press<object>({ at: [server, 'public'], wants: isPublic, tries: 'save privacy', send: () => api.setGroupPublic(server, isPublic), look: whether(server, (room) => room.public === isPublic) }),
  setAdult: (server: string, adult: boolean) =>
    press<object>({ at: [server, 'adult'], wants: adult, tries: 'save nsfw', send: () => api.setGroupAdult(server, adult), look: whether(server, (room) => room.adult === adult) }),
  liftAdultLock: (server: string) =>
    press<object>({ at: [server, 'adult lock'], tries: 'lift nsfw lock', send: () => api.liftGroupAdultLock(server), look: whether(server, (room) => !room.adult_locked) }),
  setMemberOrder: (server: string, order: Parameters<typeof api.setMemberOrder>[1]) =>
    press<object>({ at: [server, 'member order'], wants: order, tries: 'save member order', send: () => api.setMemberOrder(server, order), look: whether(server, (room) => room.member_order === order) }),
  deleteGroup: (server: string) =>
    press<object | null>({
      at: [server, 'delete'],
      doing: 'deleted',
      tries: 'delete group',
      send: () => api.deleteGroup(server),
      look: () =>
        looked(() => api.group(server, 1)).then(
          () => null,
          (err: unknown) => {
            if (statusOf(err) === 404) return DONE;
            throw err;
          }
        )
    }),
  createChannel: (server: string, name: string, kind: ChannelKind, about = '') =>
    press<Channel>({
      at: [server, 'new channel', name],
      wants: [kind, about],
      doing: 'added',
      tries: `add ${channelTitle(name, { kind })}`,
      send: () => api.createChannel(server, name, about, kind),
      look: inRoom(server, (room) => room.channels?.find((channel) => channel.name === name && channel.made_by === store.get(meAtom)) ?? null)
    }),
  editChannel: (server: string, now: Edited, was: Words, edit: Partial<Words>, turn?: SaveTurn, hadWords = showsAny(server, now, edit)) => {
    const fields = (Object.keys(edit) as (keyof Words)[]).sort();
    const at = [server, now.uid ?? now.name];
    let missing: string[] = fields;
    const orOvertaken = turn && unlessOvertaken(at, fields, turn.pressed.n, true, () => missing);
    const own = (room: GroupRoom) => editedOf(room, now, edit);
    const room = roomHere(server);
    const called = channelTitle(now.name, room ? own(room) : undefined);
    const lastWords = () => {
      const last = fields.filter((field) => !turn || !storedSince(at, field, turn.pressed.n));
      return last.length > 0 ? last : fields;
    };
    const repeats = fields.filter((field) => turn && isRepeat(at, field, edit[field]!, pressedOn(turn.pressed, field).n));
    const isDoubted = (field: keyof Words) => turn !== undefined && (edit[field] === was[field] || (field === 'name' && edit.name === now.name) || repeats.includes(field)) && mayStillLand(at, field, edit[field]!, turn.pressed.n);
    const saved = (room: GroupRoom) => (lacks(own(room), edit, lastWords()).length === 0 && !lastWords().some((field) => repeats.includes(field) && isDoubted(field)) && own(room)) || null;
    const savedOrNot = (room: GroupRoom) => {
      const last = lastWords();
      const lacking = lacks(own(room), edit, last);
      const doubted = last.filter((field) => !lacking.includes(field) && isDoubted(field));
      missing = [...lacking, ...doubted];
      if (turn) for (const field of last) if (!missing.includes(field)) foundStored(at, field, turn.pressed.n);
      if (lacking.length > 0) orUnknown(lacks(own(room), was, last).length < last.length);
      else orUnknown(doubted.length === 0);
      return missing.length === 0 ? own(room)! : null;
    };
    const parts = turn && Object.fromEntries(fields.map((field) => [field, pressedOn(turn.pressed, field)]));
    const save = async () => {
      const done = await editChannel(server, now.name, { ...edit, uid: now.uid }, turn !== undefined, turn && { ...turn, pressed: pressedOn(turn.pressed, 'name'), parts }, (send) =>
        press<SavedChannel>({
          at: [server, 'edit channel', now.uid ?? now.name, ...fields, ...(turn ? [turn.pressed.n] : []), ...(turn?.leaving ? ['once more'] : [])],
          wants: edit,
          tries: `save ${called}`,
          send,
          look: hadWords ? () => shown(server, looked(() => api.group(server, 1)).then(savedOrNot)) : inRoom(server, saved, savedOrNot)
        })
      );
      if (done.left?.length) throw partsLeft(done.left, done.name);
      return done;
    };
    return orOvertaken ? save().catch(unlessCut(turn.cut, orOvertaken)) : save();
  },
  setChannelOrder: (server: string, order: string[]) =>
    setChannelOrder(server, order, (send) =>
      press<object>({ at: [server, 'channel order'], wants: order, tries: 'save channel order', send, look: () => looked(() => api.group(server, 1)).then((room) => kept(inOrder(order, room.channels ?? []))) })
    ),
  deleteChannel: (server: string, name: string, uid?: string) => {
    const own = (room: GroupRoom | null) => room?.channels?.find((channel) => (uid ? channel.uid === uid : channel.name === name));
    const called = channelTitle(name, own(roomHere(server)));
    const isGone = (room: GroupRoom) => (own(room) ? null : DONE);
    const look = () => {
      const timesHeard = timesNameHeard(server, uid ?? name);
      return inRoom(server, isGone, (room) => {
        const channel = own(room);
        if (channel) hearChannelName(server, uid ?? name, channel.name, channel.save_seq, timesHeard);
        return isGone(room);
      })();
    };
    return press<object | void>({
      at: [server, 'delete channel', uid ?? name],
      doing: 'deleted',
      tries: `delete ${called}`,
      send: () => deleteChannel(server, name, uid),
      look
    });
  },
  createRole: (server: string, role: RoleBody) =>
    press<GroupRole>({
      at: [server, 'new role', role.name],
      doing: 'added',
      tries: `add role ${role.name}`,
      send: () => api.createRole(server, role),
      look: inRoom(server, (room) => room.roles.find((one) => one.name === role.name) ?? null)
    }),
  deleteRole: (server: string, id: string) =>
    press<object | null>({
      at: [server, 'delete role', id],
      doing: 'deleted',
      tries: `delete ${roleOf(server, id)}`,
      send: () => api.deleteRole(server, id, pressedNow()),
      look: whether(server, (room) => !room.roles.some((role) => role.id === id))
    }),
  holdRole: (server: string, id: string, name: string, holds: boolean) => {
    const is = (room: GroupRoom) => kept(!!room.holders && !!room.holders[id]?.includes(name) === holds);
    return press<object | null>({
      at: [server, 'role', id, name],
      wants: holds,
      tries: `${holds ? 'give' : 'take'} ${roleOf(server, id)}`,
      send: () => (holds ? api.giveRole(server, id, name) : api.takeRole(server, id, name)),
      look: inRoom(server, is, (room) => (orUnknown(!!room.holders) ? is(room) : null))
    });
  },
  timeout: (server: string, name: string, seconds: number, { reason = '', was = timeoutOf(server, name), add }: { reason?: string; was?: number | null; add?: number } = {}) => {
    const asked = Date.now();
    const me = store.get(meAtom);
    return press<object | null>({
      at: [server, 'timeout', name],
      wants: add === undefined ? [seconds, reason] : [was, add],
      doing: add === undefined ? 'saved' : 'extended',
      tries: `${add === undefined ? 'time out' : 'extend timeout'} ${name}`,
      send: () => api.timeoutMember(server, name, seconds, reason),
      look: inTimeouts(server, name, (now) => {
        if (!now || now.until === was) return false;
        const { from, to } = sinceOnServer(asked);
        const begins = now.until - seconds;
        if (begins >= from && begins <= to) return orUnknown(now.by === me && unspaced(now.reason) === unspaced(reason));
        return !orUnknown(was === null && now.created_at < from - CLOCKS_APART_SECS);
      })
    });
  },
  liftTimeout: (server: string, name: string) =>
    press<object | null>({
      at: [server, 'timeout', name],
      wants: 'lift',
      doing: 'lifted',
      tries: `lift timeout ${name}`,
      send: () => api.liftTimeout(server, name),
      look: inTimeouts(server, name, (timeout) => !timeout)
    }),
  kick: (server: string, name: string) =>
    press<object | null>({
      at: [server, 'kick', name],
      doing: 'kicked',
      tries: `kick ${name}`,
      send: () => api.kickMember(server, name),
      look: () => shown(server, isMember(server, name).then((stays) => kept(!stays)))
    }),
  ban: (server: string, name: string, reason: string, turn?: SaveTurn) =>
    press<object | null>({
      at: [server, 'ban', name, ...(turn?.leaving ? ['once more'] : [])],
      wants: ['ban', reason],
      doing: 'banned',
      tries: `ban ${name}`,
      send: () => api.banMember(server, name, reason, turn),
      look: inBans(server, name, (ban) => !!ban && orUnknown(unspaced(ban.reason) === unspaced(reason)))
    }),
  unban: (server: string, name: string) =>
    press<object | null>({ at: [server, 'ban', name], wants: 'unban', doing: 'unbanned', tries: `unban ${name}`, send: () => api.unbanMember(server, name), look: inBans(server, name, (ban) => !ban) }),
  voiceMute: (server: string, name: string, muted: boolean) => {
    const is = (room: GroupRoom) => kept(voiceSeatOf(room, name)?.muted === muted);
    return press<object>({
      at: [server, 'voice mute', name],
      wants: muted,
      doing: muted ? 'muted' : 'unmuted',
      tries: `${muted ? 'mute' : 'unmute'} ${name}`,
      send: () => api.voiceMute(server, name, muted),
      look: inRoom(server, is, (room) => (orUnknown(voiceSeatOf(room, name) !== null) ? is(room) : null))
    });
  },
  voiceDisconnect: (server: string, name: string) =>
    press<object | null>({
      at: [server, 'voice disconnect', name],
      doing: 'disconnected',
      tries: `disconnect ${name}`,
      send: () => api.voiceDisconnect(server, name),
      look: whether(server, (room) => voiceSeatOf(room, name) === null)
    }),
  deleteMessage: (server: string, channel: string, id: string) => serverChat(server).askDelete(channel, id),
  transfer: (server: string, name: string) =>
    press<object | null>({ at: [server, 'transfer'], wants: name, doing: 'transferred', tries: 'transfer group', send: () => api.transferOwnership(server, name), look: whether(server, (room) => !room.owner) }),
  revokeOwner: (server: string, name: string) =>
    press<object | null>({
      at: [server, 'owner', name],
      tries: `remove owner ${name}`,
      send: () => api.revokeOwner(server, name),
      look: () =>
        shown(
          server,
          looked(() => api.groupMember(server, name)).then(
            (member) => kept(!member.owner),
            (err: unknown) => {
              if (statusOf(err) === 404) return DONE;
              throw err;
            }
          )
        )
    }),
  renameEmote: (server: string, id: string, name: string, was = '') =>
    press<object>({
      at: [server, 'emote', id],
      wants: name,
      tries: `rename emote ${was}`.trim(),
      send: () => api.renameEmote(server, id, name),
      look: () => looked(() => api.groupEmotes(server)).then(({ emotes }) => kept(emotes.some((emote) => emote.id === id && emote.name === name)))
    }),
  deleteEmote: (server: string, id: string, name = '') =>
    press<object | null>({
      at: [server, 'emote', id],
      doing: 'deleted',
      tries: `delete emote ${name}`.trim(),
      send: () => api.deleteEmote(server, id),
      look: () => looked(() => api.groupEmotes(server)).then(({ emotes }) => kept(!emotes.some((emote) => emote.id === id)))
    }),
  removeWord: (server: string, word: string) =>
    press<object | null>({
      at: [server, 'word', word],
      doing: 'removed',
      tries: 'remove filter word',
      send: () => api.removeBannedWord(server, word),
      look: () => looked(() => api.bannedWords(server, { q: word, limit: LONGEST_PAGE })).then(({ items, exact }) => kept(!exact && !items.some((item) => item.normalized === word)))
    }),
  setKeepers: (server: string, names: string[]) =>
    press<{ keepers: string[] }>({
      at: [server, 'keepers'],
      wants: names,
      tries: 'save keepers',
      send: () => groupApi.keepers(server, names),
      look: inRoom(server, ({ shield }) => (shield && alike(shield.keepers, names) ? { keepers: shield.keepers } : null))
    }),
  makePrivate: (server: string, body: Parameters<typeof groupApi.flip>[1]) =>
    press<object>({ at: [server, 'private'], wants: body.shield_id, tries: 'make group private', send: () => groupApi.flip(server, body), look: whether(server, (room) => room.shield?.id === body.shield_id) }),
  approve: (server: string, name: string, wraps: WrapWire[]) =>
    press<object | null>({
      at: [server, 'request', name],
      wants: 'approve',
      doing: 'approved',
      tries: `approve ${name}`,
      send: () => groupApi.approve(server, name, wraps),
      look: () => shown(server, isMember(server, name).then(kept))
    }),
  deny: (server: string, name: string) =>
    press<object | null>({
      at: [server, 'request', name],
      wants: 'deny',
      doing: 'denied',
      tries: `deny ${name}`,
      send: () => groupApi.deny(server, name),
      look: () => looked(() => groupApi.requests(server)).then((asks) => kept(!asks.some(named(name))))
    }),
  invite: (server: string, body: Parameters<typeof groupApi.invite>[1], known: readonly GroupInvite[] | null) =>
    press<GroupInvite>({
      at: [server, 'new invite', body],
      doing: 'made',
      tries: 'make invite',
      send: () => groupApi.invite(server, body),
      look: () =>
        looked(() => groupApi.invites(server)).then((invites) => {
          if (known === null) throw new NoAnswer();
          const me = store.get(meAtom);
          const lasts = (body.expires_in_secs ?? 0) * 1000;
          const mine = (one: GroupInvite) => one.created_by === me && !one.revoked && one.auto_approve === body.auto_approve && Math.abs((one.expires_at ?? 0) - one.created_at - lasts) < INVITE_SLACK_MS;
          return invites.find((one) => mine(one) && !known.some(({ code }) => code === one.code)) ?? null;
        })
    }),
  revokeInvite: (server: string, code: string) =>
    press<object | null>({
      at: [server, 'invite', code],
      doing: 'revoked',
      tries: 'revoke invite',
      send: () => groupApi.revokeInvite(server, code),
      look: () => looked(() => groupApi.invites(server)).then((invites) => {
          const one = invites.find((invite) => invite.code === code);
          if (!one) throw new NoAnswer();
          return kept(one.revoked);
        })
    })
};
