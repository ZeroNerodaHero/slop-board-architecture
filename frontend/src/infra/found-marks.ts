import type { InfiniteData } from '@tanstack/react-query';

import { queryClient } from '@/infra/query-client';
import type { FoundGroup, FoundKind, SiteAnswer } from '@/infra/site-search';

export const FOUND_KEY = 'search-all';

const changed = <T extends { name: string }>(found: FoundKind<T>, name: string, change: (one: T) => Partial<T>): FoundKind<T> => ({
  ...found,
  items: found.items.map((one) => (one.name === name ? { ...one, ...change(one) } : one))
});

function markFound(mark: (page: SiteAnswer) => SiteAnswer) {
  queryClient.setQueriesData<InfiniteData<SiteAnswer>>({ queryKey: [FOUND_KEY] }, (old) => old && { ...old, pages: old.pages.map(mark) });
}

const recounted = (one: FoundGroup, mine: boolean, members?: number) =>
  one.mine === mine || typeof one.members !== 'number' ? {} : { members: members ?? Math.max(0, one.members + (mine ? 1 : -1)) };

export const markFoundPerson = (name: string, following: boolean) => markFound((page) => ({ ...page, people: changed(page.people, name, () => ({ following })) }));
export const markFoundGroup = (name: string, mine: boolean, members?: number) =>
  markFound((page) => ({ ...page, groups: changed(page.groups, name, (one) => ({ mine, ...recounted(one, mine, members) })) }));
