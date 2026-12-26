import { allNumbers, allText, answered, everyRow, isFields, lastCopy, numberOrNull, textOrNull } from '@/infra/last-copy';
import type { Trending, TrendingGroup } from '@/infra/api';

export const TRENDING = ['trending'];

const GROUPS = 40;

function slimGroup({ name, slug, title, tag, badge, color, text_color, about, icon, banner, members, score }: TrendingGroup): TrendingGroup {
  return { name, slug, title, tag, badge, color, text_color, about, icon, banner, public: true, members, mine: false, score };
}

export const groupsCopy = lastCopy<Trending>({
  name: 'groups',
  most: 24_000,
  now: () => answered(TRENDING),
  slim: ({ updated_at, groups }, share) => ({ updated_at, groups: groups.filter((group) => group.public !== false).slice(0, Math.round(GROUPS * share)).map(slimGroup) }),
  open(raw) {
    if (!isFields(raw)) return null;
    const groups = everyRow<TrendingGroup>(raw.groups, (row) => allText(row, 'name', 'color', 'about') && allNumbers(row, 'members') && [row.title, row.text_color].every(textOrNull) && [row.tag, row.icon, row.banner].every(numberOrNull));
    return groups && { updated_at: Number(raw.updated_at) || 0, groups };
  },
  from: ([name]) => name === TRENDING[0]
});
