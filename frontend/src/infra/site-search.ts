import { type InfiniteData, keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError, request } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { onEvents } from '@/infra/events';
import { learnSlugs } from '@/infra/group-slugs';
import { dropOnSignChange } from '@/infra/private-read';
import { queryClient } from '@/infra/query-client';
import { store } from '@/infra/store';
import { groupsMark } from '@/infra/tab-return';

export interface FoundBoard {
  slug: string;
  title: string;
  hue: number;
}

export interface FoundThread {
  board: string;
  hue: number;
  slug: string;
  subject: string;
  archived: boolean;
  archivedAt?: number | null;
  at: number;
  line: string | null;
  excerpt?: string | null;
  text?: string | null;
  thumb?: string | null;
  video?: boolean;
  no?: number | null;
  replies?: number;
  images?: number;
  lastPostAt?: number | null;
}

export interface FoundGroup {
  name: string;
  slug: string;
  title: string | null;
  tag: number | null;
  color: string;
  icon: number | null;
  mine: boolean;
  members?: number;
  line: string;
}

export interface FoundPerson {
  name: string;
  avatar: number | null;
  verified: boolean;
  oauth_verified: boolean;
  following: boolean;
  added_you?: boolean;
}

export interface FoundKind<T> {
  items: T[];
  more: boolean;
  total?: number;
  next?: string;
}

export interface SiteFound {
  boards: FoundKind<FoundBoard>;
  threads: FoundKind<FoundThread>;
  groups: FoundKind<FoundGroup>;
  people: FoundKind<FoundPerson>;
}

export interface SiteAnswer extends SiteFound {
  words: string;
  board: string | null;
  groupsAt: string;
}

export const SEARCH_LETTERS = 64;
const WAIT_MS = 200;
const LONGEST_MS = 10_000;
const KEY = 'search-all';

type Asked = Pick<SiteAnswer, 'words' | 'board'> & { archived: boolean };

const keyOf = ({ words, board, archived }: Asked) => [KEY, board, words, ...(archived ? ['archived'] : [])];

dropOnSignChange({ queryKey: [KEY] });

const changed = <T extends { name: string }>(found: FoundKind<T>, name: string, change: (one: T) => Partial<T>): FoundKind<T> => ({
  ...found,
  items: found.items.map((one) => (one.name === name ? { ...one, ...change(one) } : one))
});

function markFound(mark: (page: SiteAnswer) => SiteAnswer) {
  queryClient.setQueriesData<InfiniteData<SiteAnswer>>({ queryKey: [KEY] }, (old) => old && { ...old, pages: old.pages.map(mark) });
}

const recounted = (one: FoundGroup, mine: boolean, members?: number) =>
  one.mine === mine || typeof one.members !== 'number' ? {} : { members: members ?? Math.max(0, one.members + (mine ? 1 : -1)) };

export const markFoundPerson = (name: string, following: boolean) => markFound((page) => ({ ...page, people: changed(page.people, name, () => ({ following })) }));
export const markFoundGroup = (name: string, mine: boolean, members?: number) =>
  markFound((page) => ({ ...page, groups: changed(page.groups, name, (one) => ({ mine, ...recounted(one, mine, members) })) }));

let groupsHeard = 0;
const groupsNow = () => `${groupsHeard} ${groupsMark()}`;
const regrouped = (page?: SiteAnswer) => page?.board === null && page.groupsAt !== groupsNow();

onEvents((event) => {
  if (event.type !== 'group') return;
  const { what } = event;
  if (what === 'deleted') groupsHeard += 1;
  if ((what !== 'joined' && what !== 'left' && what !== 'banned') || event.who !== store.get(meAtom)) return;
  groupsHeard += 1;
  markFoundGroup(event.group, what === 'joined', event.members);
});

async function ask({ words, board, archived }: Asked, from: string | null, signal: AbortSignal): Promise<SiteAnswer> {
  const cut = new AbortController();
  const stop = () => cut.abort();
  signal.addEventListener('abort', stop);
  const limit = window.setTimeout(stop, LONGEST_MS);
  const groupsAt = groupsNow();
  try {
    const which = new URLSearchParams({ q: words, ...(board !== null && { board }), ...(archived && { archived: 'true' }), ...(from !== null && { [archived ? 'cursor' : 'before']: from }) });
    const found = await request<SiteFound>('GET', `/api/search/all?${which}`, undefined, { signal: cut.signal });
    learnSlugs(found.groups.items);
    return { words, board, groupsAt, ...found };
  } finally {
    window.clearTimeout(limit);
    signal.removeEventListener('abort', stop);
  }
}

async function askSure(asked: Asked, from: string | null, signal: AbortSignal): Promise<SiteAnswer> {
  const found = await ask(asked, from, signal);
  return regrouped(found) ? ask(asked, from, signal).catch(() => found) : found;
}

function joined({ pages }: InfiniteData<SiteAnswer>): SiteAnswer | undefined {
  const [first] = pages;
  return first && { ...first, threads: { items: pages.flatMap((page) => page.threads.items), more: pages.at(-1)?.threads.more ?? false } };
}

export function useSiteSearch(typed: string, board: string | null, archived = false) {
  const words = typed.trim().replace(/\s+/g, ' ');
  const [asked, setAsked] = useState<Asked>(() => ({ words: queryClient.getQueryData(keyOf({ words, board, archived })) ? words : '', board, archived }));
  if (asked.board !== board || asked.archived !== archived) setAsked({ words, board, archived });
  useEffect(() => {
    if (words === asked.words) return;
    const timer = window.setTimeout(() => setAsked({ words, board, archived }), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [words, board, archived, asked]);
  const query = useInfiniteQuery({
    queryKey: keyOf(asked),
    queryFn: ({ pageParam, signal }) => askSure(asked, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: ({ board: only, threads }) => (only !== null && threads.more ? (archived ? threads.next : threads.items.at(-1)?.no?.toString()) : undefined),
    select: joined,
    enabled: asked.words !== '',
    placeholderData: keepPreviousData,
    networkMode: 'always',
    staleTime: ({ state }) => (regrouped(state.data?.pages[0]) ? 0 : 30_000),
    retry: (count, err) => count < 1 && !(err instanceof ApiError)
  });
  return {
    found: query.data,
    failure: query.isError && !query.data ? query.error : null,
    retry: () => void query.refetch(),
    more: query.hasNextPage && !query.isFetching && !query.isPlaceholderData,
    broken: query.isFetchNextPageError,
    earlier: query.isPlaceholderData,
    next: () => void query.fetchNextPage()
  };
}
