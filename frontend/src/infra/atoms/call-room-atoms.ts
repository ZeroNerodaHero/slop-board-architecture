import { atom } from 'jotai';

import { api, type Channel, type GroupRoom } from '@/infra/api';
import { MEMBER_ROW_PX, pageFor, roomAtom } from '@/infra/atoms/room-atoms';
import { renameCallChannel } from '@/infra/atoms/voice-pip-atoms';
import { voiceCallAtom, voiceUidsAtom } from '@/infra/atoms/voice-state';
import { isDmRoom } from '@/infra/dm-call';
import { holdPresence, onEvents, releasePresence } from '@/infra/events';
import { type GroupChange, groupTopic } from '@/infra/frames';
import { takenByAnother } from '@/infra/room-changes';
import { store } from '@/infra/store';
import { replaysOnLoad, replayVoice, withVoiceChange } from '@/infra/voice-facts';

export const callRoomAtom = atom<GroupRoom | null>(null);

let held = '';
let asked = 0;
let moving = false;
const loads = new Map<number, GroupChange[]>();
const CALL_CHANNEL = '\n';

function callServer(): string {
  const call = store.get(voiceCallAtom);
  return (call.phase === 'joining' || call.phase === 'connected') && !isDmRoom(call.server) ? call.server : '';
}

function onPage(server: string): boolean {
  return store.get(roomAtom)?.name === server;
}

async function loadCallRoom(server: string): Promise<void> {
  const mine = ++asked;
  const heard: GroupChange[] = [];
  const { channel } = store.get(voiceCallAtom);
  loads.set(mine, heard);
  try {
    const room = await api.group(server, pageFor(MEMBER_ROW_PX));
    if (mine !== asked || callServer() !== server || onPage(server)) return;
    const now = replayVoice(replayAroundCall(room, heard, channel), heard);
    store.set(callRoomAtom, now);
    followCall(now);
  } catch {
    return;
  } finally {
    loads.delete(mine);
  }
}

function followCall(room: GroupRoom): void {
  const call = store.get(voiceCallAtom);
  if (call.phase === 'idle' || call.server !== room.name) return;
  const mine = callChannel(room);
  if (mine) {
    if (mine.name !== call.channel) renameCallChannel(room.name, call.channel, mine.name);
    return;
  }
  const channelUid = room.channels?.find((c) => c.name === call.channel)?.uid;
  if (channelUid) store.set(voiceCallAtom, { ...call, channelUid });
}

function sync(): void {
  const page = store.get(roomAtom);
  if (page) followCall(page);
  const server = callServer();
  if (held !== server) {
    if (held) releasePresence(groupTopic(held));
    held = server;
    if (server) holdPresence(groupTopic(server));
  }
  const room = store.get(roomAtom);
  if (server && room?.name === server) {
    asked++;
    if (store.get(callRoomAtom) !== room) store.set(callRoomAtom, room);
    return;
  }
  if (server && (moving || store.get(callRoomAtom)?.name === server)) return;
  asked++;
  if (store.get(callRoomAtom)) store.set(callRoomAtom, null);
  if (server) void loadCallRoom(server);
}

function callChannel(room: GroupRoom): Channel | undefined {
  const { channelUid } = store.get(voiceCallAtom);
  return channelUid ? room.channels?.find((c) => c.uid === channelUid) : undefined;
}

const has = (room: GroupRoom, channel: string): boolean => (room.channels ?? []).some((c) => c.name === channel);

function renamed(room: GroupRoom, from: string, to: string): GroupRoom {
  return {
    ...room,
    channels: (room.channels ?? []).filter((c) => c.name !== to).map((c) => (c.name === from ? { ...c, name: to } : c)),
    voice: room.voice ? Object.fromEntries(Object.entries(room.voice).flatMap(([c, people]) => (c === to ? [] : [[c === from ? to : c, people]]))) : room.voice
  };
}

function removed(room: GroupRoom, channel: string): GroupRoom {
  return {
    ...room,
    channels: (room.channels ?? []).filter((c) => c.name !== channel),
    voice: room.voice ? Object.fromEntries(Object.entries(room.voice).filter(([c]) => c !== channel)) : room.voice
  };
}

function nameTakenAgain(room: GroupRoom, channel: string, later: GroupChange[]): boolean {
  return later.some((change) =>
    change.what === 'channel' ? change.channel.name === channel : change.what === 'channel_renamed' && change.name === channel && !has(room, change.channel)
  );
}

function replayChannels(answer: GroupRoom, heard: GroupChange[]): GroupRoom {
  let room = answer;
  heard.forEach((change, i) => {
    if (change.what === 'channel_renamed') {
      if (has(room, change.channel) && !has(room, change.name)) room = renamed(room, change.channel, change.name);
    } else if (change.what === 'unchannel') {
      if (has(room, change.channel) && !nameTakenAgain(room, change.channel, heard.slice(i + 1))) room = removed(room, change.channel);
    }
  });
  return room;
}

function namesTaken(channel: string, heard: GroupChange[]): { names: string[]; gone: boolean; others: GroupChange[] } {
  const names = [channel];
  let gone = false;
  const others = heard.filter((change) => {
    if (change.what === 'unchannel' && change.channel === names.at(-1)) gone = true;
    if (change.what !== 'channel_renamed' || change.channel !== names.at(-1)) return true;
    names.push(change.name);
    return false;
  });
  return { names, gone, others };
}

function replayAroundCall(answer: GroupRoom, heard: GroupChange[], channel: string): GroupRoom {
  const mine = callChannel(answer);
  if (!mine) return replayChannels(answer, heard);
  const known = namesTaken(channel, heard);
  const { names, gone, others } = known.names.includes(mine.name) ? known : namesTaken(mine.name, heard);
  if (gone) return replayChannels(answer, heard);
  return renamed(replayChannels(renamed(answer, mine.name, CALL_CHANNEL), others), CALL_CHANNEL, names.at(-1) ?? mine.name);
}

function moveCall(from: string, to: string): void {
  moving = loads.has(asked);
  renameCallChannel(callServer(), from, to);
  moving = false;
}

function apply(change: GroupChange): void {
  if (replaysOnLoad(change)) for (const heard of loads.values()) heard.push(change);
  const room = store.get(callRoomAtom);
  if (change.what === 'channel_renamed') {
    if (room && change.channel !== change.name && has(room, change.channel) && !takenByAnother(room.channels, change.channel, change.uid))
      store.set(callRoomAtom, renamed(room, change.channel, change.name));
    moveCall(change.channel, change.name);
    return;
  }
  if (!room) return;
  if (change.what === 'unchannel') {
    if (!takenByAnother(room.channels, change.channel, change.uid)) store.set(callRoomAtom, removed(room, change.channel));
    return;
  }
  const next = withVoiceChange(room, change);
  if (next) store.set(callRoomAtom, next);
}

store.sub(voiceCallAtom, sync);
store.sub(roomAtom, sync);
sync();

store.sub(callRoomAtom, () => {
  const people = Object.values(store.get(callRoomAtom)?.voice ?? {}).flat();
  const was = store.get(voiceUidsAtom);
  if (people.length === was.size && people.every((p) => was.get(p.name) === p.uid)) return;
  store.set(voiceUidsAtom, new Map(people.map((p) => [p.name, p.uid])));
});

onEvents((event) => {
  const server = callServer();
  if (!server || onPage(server)) return;
  if (event.type === 'link') {
    if (event.phase === 'open') void loadCallRoom(server);
  } else if (event.type === 'group' && event.group === server) apply(event);
});
