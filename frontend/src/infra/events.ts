import { atom } from 'jotai';

import { identifiedAs, presenceChanged, presenceLost } from '@/infra/atoms/presence-atoms';
import type { LinkPhase, ServerFrame } from '@/infra/frames';
import { acquireTopic, onRtFrame, onRtPhase, onRtResume, rtIdentify, rtSteady, startRt } from '@/infra/rt/client';
import type { Release } from '@/infra/rt/refs';
import { store } from '@/infra/store';

export const eventsPhaseAtom = atom<LinkPhase>('off');

export const eventsSteady = (): boolean => store.get(eventsPhaseAtom) === 'open' && rtSteady();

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

let named: string | null | undefined;
let tookOver = false;

export const linkTookOver = (): boolean => tookOver;

function nameLink(frame: ServerFrame) {
  if (frame.type === 'me') {
    tookOver = named !== undefined && named !== frame.name;
    named = frame.name;
  } else if (frame.type === 'renamed' && frame.name === named) named = frame.to;
}

function setPhase(phase: LinkPhase) {
  if (store.get(eventsPhaseAtom) === phase) return;
  store.set(eventsPhaseAtom, phase);
  if (phase !== 'open') {
    named = undefined;
    presenceLost();
  }
  for (const l of listeners) l({ type: 'link', phase });
}

function dispatch(frame: ServerFrame) {
  nameLink(frame);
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
  startRt();
  onRtFrame((frame) => {
    if (typeof frame.topic === 'string' || RT_OWN.has(frame.type)) return;
    dispatch(frame as unknown as ServerFrame);
  });
  onRtPhase(setPhase);
  onRtResume(() => {
    named = undefined;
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
