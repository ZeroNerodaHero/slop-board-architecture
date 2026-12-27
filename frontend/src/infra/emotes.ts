import { atom, useAtomValue } from 'jotai';
import { useEffect, useSyncExternalStore } from 'react';

import { api } from '@/infra/api';
import { type AskAgain, askAgain } from '@/infra/ask-again';
import { meAtom, onViewerChange, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { onEvents } from '@/infra/events';
import { lastLogin } from '@/infra/login-mark';
import { store } from '@/infra/store';

import {
  type Emote,
  emoteIdsByName,
  encodeEmotesBy,
  type EmotePart,
  type MineAnswer,
  type MineSection,
  mineSections,
  onlyEmotesBy,
  plainEmotesBy,
  sectionEmotes
} from '@/infra/emote-text';

export {
  type Emote,
  type EmoteBadge,
  EMOTE_NAME,
  EMOTE_NAME_RULE,
  emoteIds,
  type EmotePart,
  emoteCardWords,
  emotePickerEmpty,
  emoteQueryAt,
  EMOTE_COLUMNS,
  emoteRows,
  type EmoteSlot,
  emoteSlots,
  emoteSrc,
  gridMove,
  type GroupEmote,
  isEmoteId,
  MAX_EMOTES,
  matchEmotes,
  type MineAnswer,
  type MineSection,
  rowsThatFit,
  splitEmotes,
  tokensAsTyped
} from '@/infra/emote-text';

export function plainEmotes(text: string): string {
  return plainEmotesBy(text, (id) => known.get(id)?.name);
}

export function onlyEmotes(parts: readonly EmotePart[]): boolean {
  return onlyEmotesBy(parts, (id) => known.get(id) === null);
}

const known = new Map<string, Emote | null>();
const asking = new Set<string>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
const redraws = new Set<() => void>();
const missed = new Set<string>();
const readers = new Map<string, number>();
const stillRead = () => [...missed].filter((id) => readers.has(id));
const lookAgain = askAgain(
  () => {
    const ids = stillRead();
    missed.clear();
    lookAgain.asking();
    lookAll(ids);
  },
  () => stillRead().length > 0
);
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const BATCH = 100;

function changed() {
  version += 1;
  for (const l of listeners) l();
}

function learn(list: readonly Emote[]) {
  for (const e of list) known.set(e.id.toLowerCase(), { ...e, id: e.id.toLowerCase() });
}

export function knownEmote(id: string): Emote | null | undefined {
  return known.get(id.toLowerCase());
}

function want(ids: readonly string[]) {
  let more = false;
  let owed = false;
  for (const id of ids) {
    if (known.has(id) || asking.has(id) || waiting.has(id)) continue;
    if (missed.has(id)) {
      owed = true;
      continue;
    }
    waiting.add(id);
    more = true;
  }
  if (owed) lookAgain.returned();
  if (more) flushTimer ??= setTimeout(flush, 16);
}

function flush() {
  flushTimer = null;
  const all = [...waiting];
  waiting.clear();
  lookAll(all);
}

function lookAll(ids: readonly string[]) {
  for (let i = 0; i < ids.length; i += BATCH) void look(ids.slice(i, i + BATCH));
}

async function look(ids: readonly string[]): Promise<void> {
  const link = linksOpened;
  for (const id of ids) asking.add(id);
  try {
    const answer = await api.emotes(ids, lookAgain.missing());
    learn(answer.emotes);
    for (const id of ids) asking.delete(id);
    const gone = ids.filter((id) => !known.has(id));
    for (const id of gone) known.set(id, null);
    if (gone.length > 0) for (const run of redraws) run();
    if (missed.size > 0) lookAgain.returned();
    else lookAgain.stop();
    changed();
  } catch (err) {
    for (const id of ids) asking.delete(id);
    if (lookAgain.missed(err)) {
      for (const id of ids) missed.add(id);
      if (link !== linksOpened) lookAgain.returned();
    } else if (missed.size === 0) lookAgain.stop();
  }
}

function readEmotes(raw: readonly string[]): () => void {
  const ids = raw.map((id) => id.toLowerCase());
  for (const id of ids) readers.set(id, (readers.get(id) ?? 0) + 1);
  want(ids);
  return () => {
    for (const id of ids) {
      const left = (readers.get(id) ?? 0) - 1;
      if (left > 0) readers.set(id, left);
      else readers.delete(id);
    }
  };
}

export function beforeEmotesGo(run: () => void): () => void {
  redraws.add(run);
  return () => void redraws.delete(run);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEmotes(ids: readonly string[]): Map<string, Emote | null> {
  useSyncExternalStore(subscribe, () => version);
  const key = ids.join(',');
  useEffect(() => readEmotes(ids), [key]);
  const out = new Map<string, Emote | null>();
  for (const id of ids) {
    const at = known.get(id.toLowerCase());
    if (at !== undefined) out.set(id.toLowerCase(), at);
  }
  return out;
}

export const myEmotesAtom = atom<Emote[]>([]);
export const myEmoteGroupAtom = atom<string | null>(null);
const sectionsAtom = atom<Readonly<Record<string, MineSection[]>>>({});

interface Ask {
  readers: number;
  due: boolean;
  out: boolean;
  turn: number;
  again: AskAgain;
}
const asks = new Map<string, Ask>();
let linksOpened = 0;

function returned() {
  for (const ask of asks.values()) ask.again.returned();
}

onViewerChange(() => {
  for (const ask of asks.values()) ask.again.stop();
  asks.clear();
  store.set(sectionsAtom, {});
  store.set(myEmotesAtom, []);
  store.set(myEmoteGroupAtom, null);
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) returned();
});
onEvents((event) => {
  if (event.type !== 'link' || event.phase !== 'open') return;
  linksOpened += 1;
  lookAgain.returned();
  returned();
});

function askOf(group: string): Ask {
  const had = asks.get(group);
  if (had) return had;
  const ask: Ask = {
    readers: 0,
    due: true,
    out: false,
    turn: 0,
    again: askAgain(
      () => void load(group),
      () => ask.readers > 0 && viewerSure()
    )
  };
  asks.set(group, ask);
  return ask;
}

function keep(group: string, answer: MineAnswer) {
  const sections = mineSections(answer);
  learn(sectionEmotes(sections));
  if (!group) {
    store.set(myEmoteGroupAtom, answer.group ?? null);
    store.set(
      myEmotesAtom,
      answer.emotes.map((e) => ({ ...e, id: e.id.toLowerCase() }))
    );
  }
  store.set(sectionsAtom, (was) => ({ ...was, [group]: sections }));
  changed();
}

async function load(group: string): Promise<void> {
  const ask = askOf(group);
  const turn = ++ask.turn;
  const login = lastLogin();
  const link = linksOpened;
  const wanted = () => asks.get(group) === ask && ask.turn === turn;
  const again = ask.again.missing();
  ask.due = false;
  ask.out = true;
  ask.again.asking();
  try {
    const answer = await api.myEmotes(group, again);
    if (!wanted()) return;
    if (login !== lastLogin() || !viewerSure()) throw new Error('login changed');
    ask.again.stop();
    keep(group, answer);
  } catch (err) {
    if (!wanted()) return;
    ask.due = !ask.again.missed(err);
    if (ask.due) ask.again.stop();
    else if (link !== linksOpened) ask.again.returned();
  } finally {
    if (ask.turn === turn) ask.out = false;
  }
}

function read(group: string): () => void {
  const ask = askOf(group);
  ask.readers += 1;
  if (ask.readers === 1) {
    if (ask.due) void load(group);
    else ask.again.returned();
  }
  return () => {
    ask.readers -= 1;
  };
}

export async function loadMyEmotes(): Promise<void> {
  if (!store.get(meAtom)) return;
  const kept = store.get(sectionsAtom);
  const stale = ([group, ask]: [string, Ask]) => group && (kept[group] || ask.out || (ask.readers > 0 && ask.again.missing()));
  const groups = [...asks].filter(stale).map(([group]) => group);
  await Promise.all(['', ...groups].map(load));
}

export function useMyEmoteGroup(): string | null {
  return useAtomValue(myEmoteGroupAtom);
}

export function useEmoteSections(group?: string | null): MineSection[] | null {
  const me = useAtomValue(meAtom);
  const key = group ?? '';
  const all = useAtomValue(sectionsAtom);
  useEffect(() => (me ? read('') : undefined), [me]);
  useEffect(() => (me && key ? read(key) : undefined), [key, me]);
  if (me === null) return [];
  return all[key] ?? null;
}

export function useUsableEmotes(group?: string | null): Emote[] {
  const sections = useEmoteSections(group);
  const mine = useAtomValue(myEmotesAtom);
  return sections ? sectionEmotes(sections) : mine;
}

export function usableEmotes(group?: string | null): Emote[] {
  const sections = store.get(sectionsAtom)[group ?? ''];
  return sections ? sectionEmotes(sections) : store.get(myEmotesAtom);
}

const picked = new Map<string, string>();

export function notePicked(emote: Emote) {
  picked.set(emote.name, emote.id);
}

export function encodeEmotes(text: string, group?: string | null): string {
  return encodeEmotesBy(text, usableEmotes(group), picked);
}

export function composerEmoteIds(mine: readonly Emote[]): Map<string, string> {
  return emoteIdsByName(mine, picked);
}
