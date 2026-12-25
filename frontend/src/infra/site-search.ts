import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError, request } from '@/infra/api';
import { learnSlugs } from '@/infra/group-slugs';
import { dropOnSignChange } from '@/infra/private-read';
import { queryClient } from '@/infra/query-client';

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
  at: number;
  line: string | null;
  excerpt?: string | null;
}

export interface FoundReply extends FoundThread {
  id: number;
  line: string;
}

export interface FoundGroup {
  name: string;
  slug: string;
  title: string | null;
  tag: number | null;
  color: string;
  icon: number | null;
  mine: boolean;
  line: string;
}

export interface FoundPerson {
  name: string;
  avatar: number | null;
  verified: boolean;
  oauth_verified: boolean;
  following: boolean;
}

export interface FoundKind<T> {
  items: T[];
  more: boolean;
}

export interface SiteFound {
  boards: FoundKind<FoundBoard>;
  threads: FoundKind<FoundThread>;
  replies: FoundKind<FoundReply>;
  groups: FoundKind<FoundGroup>;
  people: FoundKind<FoundPerson>;
}

export interface SiteAnswer extends SiteFound {
  words: string;
}

export const SEARCH_LETTERS = 64;
const WAIT_MS = 200;
const LONGEST_MS = 10_000;
const KEY = 'search-all';

dropOnSignChange({ queryKey: [KEY] });

async function ask(words: string, signal: AbortSignal): Promise<SiteAnswer> {
  const cut = new AbortController();
  const stop = () => cut.abort();
  signal.addEventListener('abort', stop);
  const limit = window.setTimeout(stop, LONGEST_MS);
  try {
    const found = await request<SiteFound>('GET', `/api/search/all?q=${encodeURIComponent(words)}`, undefined, { signal: cut.signal });
    learnSlugs(found.groups.items);
    return { words, ...found };
  } finally {
    window.clearTimeout(limit);
    signal.removeEventListener('abort', stop);
  }
}

export function useSiteSearch(typed: string) {
  const words = typed.trim().replace(/\s+/g, ' ');
  const [asked, setAsked] = useState(() => (queryClient.getQueryData([KEY, words]) ? words : ''));
  useEffect(() => {
    if (words === asked) return;
    const timer = window.setTimeout(() => setAsked(words), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [words, asked]);
  const query = useQuery({
    queryKey: [KEY, asked],
    queryFn: ({ signal }) => ask(asked, signal),
    enabled: asked !== '',
    placeholderData: keepPreviousData,
    networkMode: 'always',
    staleTime: 30_000,
    retry: (count, err) => count < 1 && !(err instanceof ApiError)
  });
  return { found: query.data, failure: query.isError && !query.data ? query.error : null, retry: () => void query.refetch() };
}
