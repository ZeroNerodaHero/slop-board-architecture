import { atom, useAtomValue } from 'jotai';
import { useEffect, useSyncExternalStore } from 'react';

import { api } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

import {
  type Emote,
  emoteIdsByName,
  encodeEmotesBy,
  type EmotePart,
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
  for (const raw of ids) {
    const id = raw.toLowerCase();
    if (known.has(id) || asking.has(id) || waiting.has(id)) continue;
    waiting.add(id);
    more = true;
  }
  if (!more || flushTimer) return;
  flushTimer = setTimeout(flush, 16);
}

function flush() {
  flushTimer = null;
  const all = [...waiting];
  waiting.clear();
  for (let i = 0; i < all.length; i += BATCH) {
    const batch = all.slice(i, i + BATCH);
    for (const id of batch) asking.add(id);
    api
      .emotes(batch)
      .then(
        (answer) => {
          learn(answer.emotes);
          for (const id of batch) if (!known.has(id)) known.set(id, null);
        },
        () => undefined
      )
      .finally(() => {
        for (const id of batch) asking.delete(id);
        changed();
      });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEmotes(ids: readonly string[]): Map<string, Emote | null> {
  useSyncExternalStore(subscribe, () => version);
  const key = ids.join(',');
  useEffect(() => want(ids), [key]);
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
let mineFor: string | null | undefined;
let sectionsFor: string | null | undefined;
const groupAsked = new Set<string>();

function keep(group: string, sections: MineSection[]) {
  store.set(sectionsAtom, (was) => ({ ...was, [group]: sections }));
}

async function loadGroupEmotes(group: string): Promise<void> {
  const me = store.get(meAtom);
  try {
    const answer = await api.myEmotes(group);
    if (store.get(meAtom) !== me) return;
    const sections = mineSections(answer);
    learn(sectionEmotes(sections));
    keep(group, sections);
    changed();
  } catch {
    groupAsked.delete(group);
  }
}

export async function loadMyEmotes(): Promise<void> {
  const me = store.get(meAtom);
  mineFor = me;
  if (sectionsFor !== me) {
    sectionsFor = me;
    groupAsked.clear();
    store.set(sectionsAtom, {});
  }
  if (!me) {
    store.set(myEmotesAtom, []);
    store.set(myEmoteGroupAtom, null);
    return;
  }
  const groups = Object.keys(store.get(sectionsAtom)).filter(Boolean);
  try {
    const [answer] = await Promise.all([api.myEmotes(), ...groups.map(loadGroupEmotes)]);
    if (store.get(meAtom) !== me) return;
    const sections = mineSections(answer);
    learn(sectionEmotes(sections));
    store.set(myEmoteGroupAtom, answer.group ?? null);
    store.set(
      myEmotesAtom,
      answer.emotes.map((e) => ({ ...e, id: e.id.toLowerCase() }))
    );
    keep('', sections);
    changed();
  } catch {}
}

export function useMyEmoteGroup(): string | null {
  return useAtomValue(myEmoteGroupAtom);
}

export function useMyEmotes(): Emote[] {
  const me = useAtomValue(meAtom);
  useEffect(() => {
    if (me !== undefined && me !== mineFor) void loadMyEmotes();
  }, [me]);
  return useAtomValue(myEmotesAtom);
}

export function useEmoteSections(group?: string | null): MineSection[] | null {
  const me = useAtomValue(meAtom);
  useMyEmotes();
  const key = group ?? '';
  const all = useAtomValue(sectionsAtom);
  useEffect(() => {
    if (!key || !me || groupAsked.has(key)) return;
    groupAsked.add(key);
    void loadGroupEmotes(key);
  }, [key, me]);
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
