import type { AboutPage } from '@/infra/about-blocks';
import { hear, rightNow, type When } from '@/infra/about-clock';
import { api, type RequestOptions } from '@/infra/api';
import { idOfThisLogin, meAtom, onViewerChange } from '@/infra/atoms/auth-atoms';
import { pageOf } from '@/infra/own-reads';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';

const PAGE = 'about-page';
const DRAFT = 'about-draft';
export const OTHERS_MAX = 20;

const cache = queryClient.getQueryCache();
const turns = new Map<string, number>();
const onScreen = new Map<string, Set<(page: AboutPage) => void>>();

for (const kind of [PAGE, DRAFT]) queryClient.setQueryDefaults([kind], { gcTime: Number.POSITIVE_INFINITY });

function sameTurn(key: string): () => boolean {
  const then = turns.get(key);
  return () => turns.get(key) === then;
}

const nextTurn = (key: string) => turns.set(key, (turns.get(key) ?? 0) + 1);

function shownPart(page: AboutPage): AboutPage {
  const shown = { ...page };
  for (const key of ['changed', 'cut', 'version', 'age', 'now', 'owner'] as const) delete shown[key];
  return shown;
}

function trim() {
  const me = store.get(meAtom);
  const others = cache.findAll({ queryKey: [PAGE] }).filter(({ queryKey }) => queryKey[1] !== me);
  const last = others.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt).slice(OTHERS_MAX);
  for (const query of last) cache.remove(query);
}

export const heldPage = (name: string): AboutPage | null => queryClient.getQueryData<AboutPage>([PAGE, name]) ?? null;

function holdPage(name: string, page: AboutPage): AboutPage {
  const held = queryClient.setQueryData<AboutPage>([PAGE, name], shownPart(page)) ?? page;
  trim();
  return held;
}

export function holdLive(name: string, page: AboutPage): AboutPage {
  nextTurn(`${PAGE} ${name}`);
  const held = holdPage(name, page);
  for (const show of onScreen.get(name) ?? []) show(held);
  return held;
}

export function onLive(name: string, show: (page: AboutPage) => void): () => void {
  const all = onScreen.get(name) ?? new Set();
  onScreen.set(name, all.add(show));
  return () => {
    all.delete(show);
    if (all.size === 0 && onScreen.get(name) === all) onScreen.delete(name);
  };
}

export function dropPage(name: string) {
  queryClient.removeQueries({ queryKey: [PAGE, name], exact: true });
}

export const askPage = (name: string, options?: RequestOptions): Promise<AboutPage> => pageOf(name, () => api.aboutBlocks(name, options));

export async function readPage(name: string, options?: RequestOptions): Promise<AboutPage> {
  const same = sameTurn(`${PAGE} ${name}`);
  const page = await askPage(name, options);
  return same() ? holdPage(name, page) : (heldPage(name) ?? page);
}

export function heldDraft(name: string): AboutPage | null {
  const draft = queryClient.getQueryData<AboutPage>([DRAFT, name]);
  return draft && store.get(meAtom) === name && draft.owner === idOfThisLogin() ? draft : null;
}

export function holdDraft(name: string, draft: AboutPage) {
  if (draft.version && draft.owner && draft.owner === idOfThisLogin() && store.get(meAtom) === name) queryClient.setQueryData([DRAFT, name], draft);
  else queryClient.removeQueries({ queryKey: [DRAFT, name], exact: true });
}

export function dropDraft(name: string) {
  nextTurn(`${DRAFT} ${name}`);
  queryClient.removeQueries({ queryKey: [DRAFT, name], exact: true });
}

export async function askDraft(name: string, timeoutMs?: number): Promise<{ asked: When; draft: AboutPage }> {
  const asked = rightNow();
  const same = sameTurn(`${DRAFT} ${name}`);
  const draft = await pageOf(name, () => api.aboutDraft(name, timeoutMs));
  hear(asked, draft.now);
  if (same()) holdDraft(name, draft);
  return { asked, draft };
}

export function forgetHeld() {
  for (const kind of [PAGE, DRAFT]) queryClient.removeQueries({ queryKey: [kind] });
  turns.clear();
}

onViewerChange(forgetHeld);
