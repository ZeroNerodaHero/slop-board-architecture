import { atom } from 'jotai';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { guestToken, keepGuestToken, nickAtom } from '@/infra/atoms/chat-atoms';
import { identifiedAs, presenceChanged, presenceLost } from '@/infra/atoms/presence-atoms';
import { socketLink, socketTick } from '@/infra/debug/sockets';
import type { LinkPhase, ServerFrame } from '@/infra/frames';
import { acquireTopic, onRtFrame, onRtPhase, onRtResume, rtIdentify, startRt } from '@/infra/rt/client';
import type { Release } from '@/infra/rt/refs';
import { store } from '@/infra/store';

export const eventsPhaseAtom = atom<LinkPhase>('off');

export type EventsListener = (event: ServerFrame | { type: 'link'; phase: LinkPhase }) => void;
const listeners = new Set<EventsListener>();

export function onEvents(listener: EventsListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const watching = new Set<string>();
const held = new Map<string, number>();
const acquired = new Map<string, Release>();
let started = false;

function wanted(name: string): boolean {
  return watching.has(name) || held.has(name);
}

function nickForHello(): string | null {
  if (store.get(meAtom)) return null;
  const nick = store.get(nickAtom).trim();
  return nick || null;
}

function guestForHello(): string | null {
  return nickForHello() ? guestToken() : null;
}

function setPhase(phase: LinkPhase) {
  if (store.get(eventsPhaseAtom) === phase) return;
  store.set(eventsPhaseAtom, phase);
  if (phase !== 'open') presenceLost();
  for (const l of listeners) l({ type: 'link', phase });
}

function dispatch(frame: ServerFrame) {
  if (frame.type === 'me') identifiedAs(frame.name, frame.presence, frame.status);
  else if (frame.type === 'presence') presenceChanged(frame.name, frame.presence);
  for (const l of listeners) l(frame);
}

const RT_OWN = new Set(['ready', 'subbed', 'ack', 'nack', 'authed', 'behind', 'beat', 'gap', 'error']);

function topicOfWatch(name: string): string {
  if (name.startsWith('group:') || name.startsWith('board:')) return name;
  return `presence:${name}`;
}

function watchOfTopic(topic: string): string | null {
  if (topic.startsWith('group:') || topic.startsWith('board:')) return topic;
  if (topic.startsWith('presence:')) return topic.slice('presence:'.length);
  return null;
}

function watch(name: string) {
  if (!started || acquired.has(name)) return;
  acquired.set(name, acquireTopic(topicOfWatch(name)));
}

function unwatch(name: string) {
  const release = acquired.get(name);
  acquired.delete(name);
  release?.();
}

export function startEvents(): void {
  if (started) return;
  started = true;
  startRt(nickForHello, guestForHello);
  onRtFrame((frame) => {
    if (frame.type === 'ready' || frame.type === 'authed') keepGuestToken(frame.guest);
    if (typeof frame.topic === 'string' || RT_OWN.has(frame.type)) return;
    socketTick('events');
    dispatch(frame as unknown as ServerFrame);
  });
  onRtPhase((phase) => {
    socketLink('events', phase, '/rt');
    setPhase(phase);
  });
  onRtResume(() => {
    if (store.get(eventsPhaseAtom) !== 'open') return;
    for (const l of listeners) l({ type: 'link', phase: 'open' });
  });
  for (const name of new Set([...watching, ...held.keys()])) watch(name);
}

export function reconnectEvents(): void {
  if (started) rtIdentify();
}

export function watchPresence(name: string): void {
  if (watching.has(name)) return;
  const before = wanted(name);
  watching.add(name);
  if (!before) watch(name);
}

export function unwatchPresence(name: string): void {
  if (!watching.delete(name)) return;
  if (!wanted(name)) unwatch(name);
}

export function holdPresence(name: string): void {
  const before = wanted(name);
  held.set(name, (held.get(name) ?? 0) + 1);
  if (!before) watch(name);
}

export function releasePresence(name: string): void {
  const count = held.get(name) ?? 0;
  if (count === 0) return;
  if (count === 1) held.delete(name);
  else held.set(name, count - 1);
  if (!wanted(name)) unwatch(name);
}

export function wantsPresence(name: string): boolean {
  return wanted(name);
}

export function holdTopic(topic: string): Release {
  const name = watchOfTopic(topic);
  if (name === null) return () => undefined;
  holdPresence(name);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releasePresence(name);
  };
}
