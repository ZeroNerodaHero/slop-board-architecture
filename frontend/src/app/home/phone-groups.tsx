import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAtom, useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { Failed } from '@/app/home/phone-lists'
import { groupBanner, groupWords, type TrendingGroup } from '@/infra/api'
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms'
import { joinErrorAtom, joinGroup } from '@/infra/atoms/groups-atoms'
import { trendingQuery } from '@/infra/atoms/home-atoms'
import { groupPath } from '@/infra/group-slugs'
import { BuryWall } from '@/shared-components/bury-wall'
import { Button, buttonClassName } from '@/shared-components/Button'
import { GroupMark } from '@/shared-components/GroupMark'
import { TextNotice } from '@/shared-components/NoticeDialog'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const DECK = 'grid grid-cols-2 gap-2'
const JOIN = 'h-11 w-full shrink-0 px-0 text-[13px]'
const EAGER = 6

export function usePhoneGroups() {
  const query = useQuery(trendingQuery)
  const groups = useMemo(() => query.data?.groups.filter((group) => group.public !== false), [query.data])
  return { groups, failed: !!query.error && !query.data, retry: () => void query.refetch() }
}

function PersonIcon() {
  return (
    <svg aria-hidden width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.5" className="shrink-0">
      <rect x="3.5" y="1" width="4" height="4" />
      <path d="M1.5 10.5V7.5h8v3" />
    </svg>
  )
}

function JoinButton({ group, title }: { group: TrendingGroup; title: string }) {
  const me = useAtomValue(meAtom)
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  if (group.mine) {
    return (
      <span aria-hidden data-joined className={buttonClassName('secondary', cn(JOIN, 'pointer-events-none text-textSecondary'), 'sm')}>
        joined
      </span>
    )
  }
  async function join() {
    if (me === null) {
      openAuthDialog('login')
      return
    }
    if (!me || busy) return
    setBusy(true)
    const done = await joinGroup(group.name)
    if (done?.pending) setAsked(true)
    else if (done) await client.invalidateQueries({ queryKey: ['trending'] })
    setBusy(false)
  }
  return (
    <Button
      size="sm"
      variant="primary"
      className={JOIN}
      aria-label={asked ? `asked to join ${title}` : `join ${title}`}
      disabled={busy || asked}
      aria-busy={busy}
      onClick={() => void join()}
    >
      {asked ? 'asked' : 'join'}
    </Button>
  )
}

function GroupCard({ group, rank }: { group: TrendingGroup; rank: number }) {
  const { title, tag } = groupWords(group)
  const banner = groupBanner(group.name, group.banner, 'wide')
  const ink = { color: `color-mix(in oklab, ${group.color} 55%, rgb(var(--text-primary)))` }
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-t-[3px] border-secondaryStroke bg-backgroundSecondary p-[3px]" style={{ borderTopColor: group.color }}>
      <Link
        id={`home-group-row-${group.name}`}
        to={groupPath(group.name)}
        aria-label={`${title}${tag ? ` #${tag}` : ''}, ${counted(group.members, 'member', 'members')}${group.mine ? ', joined' : ''}`}
        className="group/card block min-w-0 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      >
        <span aria-hidden className="flex h-7 min-w-0 items-baseline gap-1 px-1 leading-7">
          <span className="truncate text-[13.5px] font-bold tracking-[-0.01em] text-textPrimary group-hover/card:text-primaryBlueHover">{title}</span>
          {tag && <span className="shrink-0 font-code text-[11px] text-textTertiary">#{tag}</span>}
          <span className="ml-auto flex shrink-0 items-center gap-[3px] font-code text-xs font-bold leading-7" style={ink}>
            <PersonIcon />
            {compactCount(group.members)}
          </span>
        </span>
        <span aria-hidden className="relative block h-[92px] overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary group-hover/card:border-primaryBlue">
          {banner ? (
            <img
              src={banner.src}
              srcSet={banner.srcSet}
              sizes="50vw"
              alt=""
              loading={rank <= EAGER ? 'eager' : 'lazy'}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <BuryWall color={group.color} seed={group.name} className="block h-full w-full" />
          )}
          <span className="absolute bottom-[5px] left-[5px] block h-[38px] w-[38px] overflow-hidden rounded-avatar border bg-backgroundSecondary" style={{ borderColor: group.color }}>
            <GroupMark name={group.name} color={group.color} icon={group.icon} className="h-full w-full" />
          </span>
          <span className="absolute right-0 top-0 flex h-[18px] items-center border-b border-l border-secondaryStroke bg-background px-[5px] font-code text-[10px]" style={ink}>
            no.{rank}
          </span>
        </span>
        <span aria-hidden className="mt-[3px] flex h-[22px] items-center rounded-card bg-backgroundTertiary px-1 font-code text-[9.5px] text-textSecondary bubble:px-2">
          open group
        </span>
        <span aria-hidden className="block h-11 px-1 pt-1.5 text-[11.5px] leading-[1.3] text-textSecondary">
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{group.about}</span>
        </span>
      </Link>
      <JoinButton group={group} title={title} />
    </li>
  )
}

export function PhoneGroups({ groups, failed, retry }: ReturnType<typeof usePhoneGroups>) {
  const [joinError, setJoinError] = useAtom(joinErrorAtom)
  useEffect(() => () => setJoinError(''), [setJoinError])
  return (
    <>
      <h2 className="flex items-baseline gap-2 px-0.5 pb-2 pt-3.5 font-code text-[11px] leading-[14px] text-textTertiary">
        <b className="font-medium text-textSecondary">trending groups</b>
        {groups && groups.length > 0 && (
          <span>
            {groups.length} this week · {groups.filter((group) => group.mine).length} joined
          </span>
        )}
      </h2>
      {!groups && !failed && (
        <Skeleton id="home-groups-loading" className={DECK}>
          {Array.from({ length: EAGER }, (_, at) => (
            <Bone key={at} className="h-[243px] w-full rounded-card" />
          ))}
        </Skeleton>
      )}
      {failed && <Failed id="home-groups-failed" words="groups did not load" retry={retry} />}
      {groups && groups.length > 0 && (
        <ul id="home-groups-list" aria-label="trending groups" className={DECK}>
          {groups.map((group, at) => (
            <GroupCard key={group.name} group={group} rank={at + 1} />
          ))}
        </ul>
      )}
      {groups?.length === 0 && (
        <p id="home-groups-empty" className="flex h-16 items-center justify-center rounded-card border border-dashed border-secondaryStroke font-code text-xs text-textTertiary">
          no groups yet
        </p>
      )}
      <TextNotice id="groups-join-error" text={joinError} onClose={() => setJoinError('')} />
    </>
  )
}
