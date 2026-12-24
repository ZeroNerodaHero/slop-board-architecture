import { atom } from 'jotai';

import { api, type DmCallAnswer, type GroupRoom, messageOf } from '@/infra/api';
import { meAtom, myIdAtom, onLeaving, untilViewerSure, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { dmMovedAtom, dmsAtom, showDmNotice } from '@/infra/atoms/dm-atoms';
import { followingAtom } from '@/infra/atoms/follow-atoms';
import { voiceCallAtom } from '@/infra/atoms/voice-state';
import { HeardCalls, isCallOver, isCallStep } from '@/infra/calls-heard';
import { BRIEF_MS, briefPhase, callExit, type DmCallPhase, inCallRoom, RING_MS } from '@/infra/dm-call';
import { onEvents } from '@/infra/events';
import type { CallChange, ServerFrame } from '@/infra/frames';
import { store } from '@/infra/store';
import { type Signed, signedAway } from '@/infra/voice-call';

export interface DmCall {
  id: string;
  peer: string;
  peerWas?: string[];
  server: string;
  channel: string;
  phase: DmCallPhase;
  since: number | null;
}

export interface DmRing {
  id: string;
  from: string;
  avatar: number | null;
  server: string;
  channel: string;
}

export const dmCallAtom = atom<DmCall | null>(null);
export const dmRingAtom = atom<DmRing | null>(null);
export const dmCallBusyAtom = atom(false);

let ringTimer: ReturnType<typeof setTimeout> | null = null;
let briefTimer: ReturnType<typeof setTimeout> | null = null;
let lastId = '';
let logins = 0;
const pressed = new Set<Press>();
const early: { event: CallFrame; at: number }[] = [];
const heard = new HeardCalls<number>();

interface Press {
  id: string;
  peer: string;
}

type CallFrame = Extract<ServerFrame, { type: 'call' }>;

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

const voice = () => import('@/infra/atoms/voice-atoms');

function avatarOf(name: string): number | null {
  return store.get(dmsAtom).find((d) => d.name === name)?.avatar ?? store.get(followingAtom)?.find((f) => f.name === name)?.avatar ?? null;
}

export function dmCallRoom(call: Pick<DmCall, 'server' | 'channel' | 'peer' | 'peerWas'>, me: string, myAvatar: number | null): GroupRoom {
  const avatar = avatarOf(call.peer);
  return {
    name: call.server,
    badge: '',
    color: '',
    about: '',
    members: 2,
    mine: true,
    owner: false,
    icon: null,
    banner: null,
    perms: { appearance: false, roles: false, channels: false, kick: false, ban: false },
    roles: [],
    channels: [{ name: call.channel, about: '', can_delete: false, kind: 'voice' }],
    roster: [
      { name: me, owner: false, roles: [], avatar: myAvatar },
      { name: call.peer, owner: false, roles: [], avatar },
      ...(call.peerWas ?? []).map((name) => ({ name, owner: false, roles: [], avatar }))
    ]
  };
}

function inRoom(call: Pick<DmCall, 'server'>): boolean {
  return inCallRoom(call.server, store.get(voiceCallAtom));
}

function setCall(next: DmCall | null) {
  if (briefTimer) clearTimeout(briefTimer);
  briefTimer = null;
  if (next) lastId = next.id;
  store.set(dmCallAtom, next);
}

function brief(call: DmCall, phase: 'declined' | 'no answer') {
  setCall({ ...call, phase });
  briefTimer = setTimeout(() => {
    briefTimer = null;
    if (store.get(dmCallAtom)?.id === call.id) store.set(dmCallAtom, null);
  }, BRIEF_MS);
}

async function stays(login: number): Promise<boolean> {
  await untilViewerSure();
  return login === logins;
}

async function enter(answer: DmCallAnswer, login: number, press: Press): Promise<void> {
  const { joinVoice } = await voice();
  const me = store.get(meAtom);
  if (!me || login !== logins) return;
  const call: DmCall = { id: answer.id, peer: answer.peer, server: answer.server, channel: answer.channel, phase: 'calling', since: null };
  const news = heard.of(answer.id);
  if (news && isCallOver(news.what)) {
    if (answer.state === 'ringing' && news.what !== 'ended') brief(call, news.what === 'declined' ? 'declined' : 'no answer');
    return;
  }
  const since = answer.state === 'accepted' ? Date.now() : news?.what === 'accepted' ? news.kept : null;
  const joined = joinVoice(answer.server, answer.channel, me);
  pressed.delete(press);
  setCall({ ...call, phase: since === null ? 'calling' : 'live', since });
  await joined;
}

export async function startDmCall(peer: string): Promise<void> {
  if (store.get(dmCallBusyAtom)) return;
  store.set(dmCallBusyAtom, true);
  const login = logins;
  const press = { id: newId(), peer };
  try {
    const { TAB } = await voice();
    if (login !== logins) return;
    pressed.add(press);
    const answer = await api.startDmCall(peer, press.id, TAB);
    if (!(await stays(login))) return;
    if (store.get(dmRingAtom)?.id === answer.id) stopRing();
    await enter(answer, login, press);
  } catch (err) {
    if (await stays(login)) showDmNotice(messageOf(err));
  } finally {
    pressed.delete(press);
    if (login === logins) store.set(dmCallBusyAtom, false);
  }
}

export async function acceptDmCall(): Promise<void> {
  const ring = store.get(dmRingAtom);
  if (!ring) return;
  stopRing();
  heard.hear(ring.id, 'accepted', Date.now());
  const login = logins;
  const press = { id: ring.id, peer: ring.from };
  pressed.add(press);
  try {
    const { TAB } = await voice();
    if (login !== logins) return;
    const answer = await api.acceptDmCall(ring.from, ring.id, TAB);
    if (!(await stays(login))) return;
    await enter(answer, login, press);
  } catch (err) {
    if (await stays(login)) showDmNotice(messageOf(err));
  } finally {
    pressed.delete(press);
  }
}

export function declineDmCall(): void {
  const ring = store.get(dmRingAtom);
  if (!ring) return;
  stopRing();
  heard.hear(ring.id, 'declined', Date.now());
  api.declineDmCall(ring.from, ring.id).catch(() => undefined);
}

export function endDmCall(): void {
  const call = store.get(dmCallAtom);
  if (!call) return;
  setCall(null);
  lastId = '';
  if (briefPhase(call.phase)) return;
  api.endDmCall(call.peer, call.id).catch(() => undefined);
  if (inRoom(call)) void voice().then((v) => v.leaveVoice());
}

function ring(change: CallChange & { what: 'ringing' }, from: string, at: number) {
  const left = Math.min(RING_MS, Math.max(1, change.ring) * 1000) - (Date.now() - at);
  if (left <= 0 || store.get(dmRingAtom)?.id === change.id) return;
  const call = store.get(dmCallAtom);
  if (call && call.peer === from && !briefPhase(call.phase)) return;
  if (ringTimer) clearTimeout(ringTimer);
  store.set(dmRingAtom, { id: change.id, from, avatar: change.avatar ?? avatarOf(from), server: change.server, channel: change.channel });
  ringTimer = setTimeout(() => {
    if (store.get(dmRingAtom)?.id === change.id) stopRing();
  }, left);
  startTone();
}

function stopRing() {
  if (ringTimer) clearTimeout(ringTimer);
  ringTimer = null;
  store.set(dmRingAtom, null);
  stopTone();
}

function over(id: string, what: 'declined' | 'missed' | 'ended', peer: string, server: string, channel: string, caller: boolean) {
  if (store.get(dmRingAtom)?.id === id) stopRing();
  const call = store.get(dmCallAtom);
  const ours = call?.id === id ? call : lastId === id ? { id, peer, server, channel, phase: 'calling' as const, since: null } : null;
  if (!ours) return;
  const was = inRoom(ours);
  if (caller && what !== 'ended' && ours.phase !== 'live') brief(ours, what === 'declined' ? 'declined' : 'no answer');
  else if (call?.id === id) setCall(null);
  if (was) void voice().then((v) => v.leaveVoice());
}

onEvents((event) => {
  if (event.type !== 'call') return;
  if (store.get(meAtom) === undefined || (event.what === 'ringing' && !viewerSure())) early.push({ event, at: Date.now() });
  else callNews(event, Date.now());
});

function hearEarly() {
  if (store.get(meAtom) === undefined || !viewerSure()) return;
  for (const { event, at } of early.splice(0)) callNews(event, at);
}

function callNews(event: CallFrame, at: number) {
  const me = store.get(meAtom);
  if (!me || (event.caller !== me && event.callee !== me)) return;
  const since = event.what === 'accepted' ? at - (event.secs ?? 0) * 1000 : at;
  if (isCallStep(event.what) && 'id' in event && !heard.hear(event.id, event.what, since)) return;
  const peer = event.caller === me ? event.callee : event.caller;
  const caller = event.caller === me;
  switch (event.what) {
    case 'ringing':
      if (!caller) ring(event, peer, at);
      break;
    case 'accepted': {
      if (store.get(dmRingAtom)?.id === event.id) stopRing();
      const call = store.get(dmCallAtom);
      if (call?.id === event.id && call.phase === 'calling') setCall({ ...call, phase: 'live', since });
      break;
    }
    case 'declined':
    case 'missed':
    case 'ended':
      over(event.id, event.what, peer, event.server, event.channel, caller);
      break;
    default:
      break;
  }
}

store.sub(voiceCallAtom, () => {
  const call = store.get(dmCallAtom);
  if (!call) return;
  const exit = callExit(call, store.get(voiceCallAtom));
  if (!exit) return;
  if (exit.notice) showDmNotice(exit.notice);
  setCall(null);
  if (exit.forget) lastId = '';
  if (exit.end) api.endDmCall(call.peer, call.id).catch(() => undefined);
  if (exit.leave) {
    void voice().then((v) => {
      const now = store.get(voiceCallAtom);
      if (now.phase === 'failed' && now.server === call.server) v.leaveVoice();
    });
  }
});

onLeaving(() => {
  logins += 1;
  endDmCall();
  for (const { peer, id } of pressed) api.endDmCall(peer, id).catch(() => undefined);
  pressed.clear();
  store.set(dmCallBusyAtom, false);
});

let signedAs: Signed = { name: store.get(meAtom), id: store.get(myIdAtom) };
function signedChanged() {
  const was = signedAs;
  signedAs = { name: store.get(meAtom), id: store.get(myIdAtom) };
  if (!signedAway(was, signedAs)) return;
  logins += 1;
  heard.clear();
  pressed.clear();
  store.set(dmCallBusyAtom, false);
  stopRing();
  setCall(null);
}
store.sub(meAtom, signedChanged);
store.sub(myIdAtom, signedChanged);
store.sub(meAtom, hearEarly);
store.sub(viewerUnsureAtom, hearEarly);

store.sub(dmMovedAtom, () => {
  const moved = store.get(dmMovedAtom);
  if (!moved) return;
  const call = store.get(dmCallAtom);
  if (call?.peer === moved.from) store.set(dmCallAtom, { ...call, peer: moved.to, peerWas: [...(call.peerWas ?? []), moved.from].filter((name) => name !== moved.to) });
  const ring = store.get(dmRingAtom);
  if (ring?.from === moved.from) store.set(dmRingAtom, { ...ring, from: moved.to });
});

let tone: ReturnType<typeof setInterval> | null = null;
const TONE_EVERY_MS = 2000;

function startTone() {
  if (tone) return;
  const ring = () => {
    if (store.get(dmRingAtom)) void import('@/infra/sounds').then((sounds) => sounds.playSound('notification'));
  };
  tone = setInterval(ring, TONE_EVERY_MS);
  ring();
}

function stopTone() {
  if (!tone) return;
  clearInterval(tone);
  tone = null;
}
