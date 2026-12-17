type Named = { name: string };

type Grouped = { name: string; members: number };
type Joined = Grouped & { favorite?: boolean; joined_at?: number | null; created_at?: number };

export function featuredGroup<G extends Grouped>(groups: readonly G[]): G | null {
  let best: G | null = null;
  for (const group of groups) {
    if (!best) {
      best = group;
      continue;
    }
    if (group.members > best.members) best = group;
  }
  return best;
}

export type GroupSort = 'members' | 'recent' | 'oldest';

export const GROUP_SORTS: readonly { id: GroupSort; label: string }[] = [
  { id: 'members', label: 'most members' },
  { id: 'recent', label: 'recently joined' },
  { id: 'oldest', label: 'oldest joined' }
];

export function joinedAt(group: Joined): number {
  return group.joined_at ?? group.created_at ?? 0;
}

export function favoritesFirst<G extends { favorite?: boolean }>(groups: readonly G[]): G[] {
  return [...groups].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite));
}

export function favoritesInOrder<G extends Named & { favorite?: boolean }>(groups: readonly G[], rank: ReadonlyMap<string, number>): G[] {
  const at = (g: G) => rank.get(g.name) ?? Number.MAX_SAFE_INTEGER;
  return [...groups].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || at(a) - at(b));
}

export function sortGroups<G extends Joined>(groups: readonly G[], sort: GroupSort): G[] {
  const order = (a: G, b: G) => (sort === 'members' ? b.members - a.members : sort === 'recent' ? joinedAt(b) - joinedAt(a) : joinedAt(a) - joinedAt(b));
  return [...groups].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || order(a, b));
}
