import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { bannerUrl, groupWords, readJson, type Explore, type LiveGroup } from '@/api/live'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { GroupIcon, SourceChip } from '@/components/Marks'
import { fieldClass } from '@/components/Marks'
import { MOCK_GROUPS } from '@/mocks/groups'
import { usePrefs } from '@/prefs'

export function GroupsPage() {
  const mock = usePrefs().forceMock
  const [q, setQ] = useState('')
  const [blocked, setBlocked] = useState(false)
  const query = useQuery({
    queryKey: ['explore', mock],
    retry: false,
    queryFn: () => readJson<Explore>('/api/explore')
  })
  const live = query.data?.ok ? (query.data.data.discover ?? []).filter((group) => group.public !== false) : null
  const groups = live ?? MOCK_GROUPS
  const mocked = !query.isPending && !query.data?.ok
  const word = q.trim().toLowerCase()
  const shown = groups.filter((group) => {
    const words = groupWords(group)
    return !word || `${words.title} ${group.name} ${group.about ?? ''}`.toLowerCase().includes(word)
  })

  return (
    <div className="md:h-full md:overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 px-4 py-4">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="border-l-4 border-primaryBlue pl-3 text-2xl font-semibold">groups</h1>
          <SourceChip mocked={mocked} />
          <Button className="ml-auto" size="sm" variant="primary" onClick={() => setBlocked(true)}>
            new group
          </Button>
        </header>
        <label className="sr-only" htmlFor="group-search">
          search groups
        </label>
        <input id="group-search" value={q} placeholder="search" onChange={(e) => setQ(e.target.value)} className={fieldClass} />
        {query.isPending && !mock && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from({ length: 4 }, (_, i) => (
              <li key={i} className="h-28 rounded-card border border-primaryStroke bg-backgroundSecondary" />
            ))}
          </ul>
        )}
        {!query.isPending || mock ? (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {shown.map((group) => (
              <GroupCard key={group.name} group={group} />
            ))}
          </ul>
        ) : null}
        {shown.length === 0 && !query.isPending && <p className="text-sm text-textTertiary">no groups</p>}
      </div>
      {blocked && <ConfirmDialog id="new-group" title="new group" message="not in this preview" yes="ok" alone onYes={() => setBlocked(false)} onNo={() => setBlocked(false)} />}
    </div>
  )
}

function GroupCard({ group }: { group: LiveGroup }) {
  const words = groupWords(group)
  const banner = bannerUrl(group.name, group.banner)
  const home = group.channels?.find((channel) => channel.home)?.name ?? group.channels?.find((channel) => channel.kind !== 'voice')?.name ?? 'general'
  return (
    <li>
      <Link to={`/groups/${group.name}/${home}`} className="flex overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
        <span aria-hidden className="relative h-28 w-28 shrink-0" style={{ backgroundColor: group.color ?? '#4f8bff' }}>
          {banner && <img src={banner} alt="" className="h-full w-full object-cover" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
          <span className="flex items-center gap-2">
            <GroupIcon name={group.name} color={group.color ?? '#4f8bff'} icon={group.icon} className="h-8 w-8" />
            <span className="truncate font-semibold">
              {words.title}
              {words.tag && <span className="ml-1 font-normal text-textSecondary">#{words.tag}</span>}
            </span>
          </span>
          <span className="line-clamp-2 text-sm text-textSecondary">{group.about}</span>
          <span className="text-xs tabular-nums text-textTertiary">{group.members ?? 0} members</span>
        </span>
      </Link>
    </li>
  )
}
