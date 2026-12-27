import { useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { favoritesFirst, sortGroups } from '@/app/home/arrange'
import { groupMatches, mayDiscover, type Server, type TrendingGroup } from '@/infra/api'
import { meAtom, viewerSure } from '@/infra/atoms/auth-atoms'
import { isOwnExplore, loadExplore, SERVERS_FRESH_MS } from '@/infra/atoms/groups-atoms'
import { lastWho, type OwnGroup } from '@/infra/last-who'
import { TAB_LONG } from '@/infra/query-client'
import { olderThanOrRegrouped } from '@/infra/tab-return'

export const EXPLORE = ['explore']

export type Listed = Omit<TrendingGroup, 'score'> & Pick<Server, 'adult'>
export type Row = { group: Listed; rank?: number }
type Place = { name: string; rank?: number }
export type Held = { places: Place[]; joined: string[] }

const BONES = 3

function rowsOf(trending: readonly TrendingGroup[], others: readonly Server[] | undefined, own: readonly OwnGroup[], held: Held | null): Row[] {
  const joined = new Set(held?.joined)
  const mine = new Set(own.map((group) => group.name))
  const open = new Map<string, Listed>()
  const add = (group: Listed) => {
    if (mayDiscover(group) && !open.has(group.name)) open.set(group.name, group)
  }
  const ranks = new Map(trending.map((group, at) => [group.name, at + 1]))
  const strange = (group: Listed) => joined.has(group.name) || (!group.mine && !mine.has(group.name))
  for (const group of own) if (joined.has(group.name)) add(group)
  if (others) {
    const known = new Map(others.map((group) => [group.name, group]))
    for (const { name } of trending) {
      const group = known.get(name)
      if (group && strange(group)) add(group)
    }
    for (const group of sortGroups(others, 'members')) if (strange(group)) add(group)
  } else for (const group of trending) if (strange(group)) add(group)
  const placed = new Set(held?.places.map((place) => place.name))
  return [
    ...(held?.places ?? []).flatMap(({ name, rank }) => {
      const group = open.get(name)
      return group ? [{ group, rank }] : []
    }),
    ...[...open.values()].filter((group) => !placed.has(group.name)).map((group) => ({ group, rank: ranks.get(group.name) }))
  ]
}

interface Known {
  trending: TrendingGroup[] | undefined
  trendingFailed: boolean
  words: string
  seen: boolean
  held: Held | null
}

export function useGroupLists({ trending, trendingFailed, words, seen, held }: Known) {
  const q = words.trim().toLowerCase()
  const me = useAtomValue(meAtom)
  const wanted = seen || q !== ''
  const query = useQuery({
    queryKey: EXPLORE,
    queryFn: loadExplore,
    enabled: ({ state }) => viewerSure() && (wanted || (!!me && (!state.data || !isOwnExplore(state.data)))),
    staleTime: SERVERS_FRESH_MS,
    refetchOnWindowFocus: olderThanOrRegrouped(SERVERS_FRESH_MS),
    ...TAB_LONG
  })
  const data = query.data && isOwnExplore(query.data) ? query.data : undefined
  const who = data ? undefined : lastWho()
  const visitor = me === null || (me === undefined && who?.name === null)
  const own: readonly OwnGroup[] | undefined = visitor ? undefined : (data?.yours ?? who?.own?.yours)

  const rows = useMemo(() => rowsOf(trending ?? [], data?.discover, own ?? [], held), [trending, data, own, held])
  const yours = useMemo(() => own && favoritesFirst(own.filter((group) => !held?.joined.includes(group.name) || !mayDiscover(group))), [own, held])

  const out = !!query.error && !data
  const known = !!data || rows.length > 0
  const yoursWait = !visitor && !yours && !out
  const found = { yours: (yours ?? []).filter((group) => groupMatches(group, q)), discover: rows.filter(({ group }) => groupMatches(group, q)) }
  const none = found.yours.length === 0 && found.discover.length === 0
  const made = own?.filter((group) => group.owner).length ?? 0
  const cap = data ? (data.groups_per_owner ?? 1) : who?.own?.cap

  return {
    q,
    ...found,
    visitor,
    yoursWait,
    yoursFailed: !visitor && !yours && out,
    yoursBones: Math.max(1, Math.min(BONES, who?.joined.length ?? 1)),
    discoverWaits: yoursWait || (!trending && !trendingFailed) || (!known && !out),
    discoverFailed: !known && out,
    looking: q !== '' && none && !data && !out,
    broken: q !== '' && out,
    missed: q !== '' && none && !!data,
    full: !visitor && cap !== undefined && made >= cap ? { made, cap } : null,
    sure: !!data || out,
    again: () => void query.refetch(),
    hold: (name: string): Held => ({ places: held?.places ?? rows.map(({ group, rank }) => ({ name: group.name, rank })), joined: [...(held?.joined ?? []), name] })
  }
}
