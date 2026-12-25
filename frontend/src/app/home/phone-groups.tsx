import { RiGlobalLine } from '@remixicon/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAtom, useAtomValue } from 'jotai'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { sortGroups } from '@/app/home/arrange'
import { useShownOnce } from '@/app/home/page-shown'
import { Failed } from '@/app/home/phone-lists'
import { type Explore, groupBanner, groupMatches, groupWords, type Trending, type TrendingGroup } from '@/infra/api'
import { meAtom, onAccountLeft, openAuthDialog, sameAccount, viewerSure } from '@/infra/atoms/auth-atoms'
import { joinErrorAtom, joinGroup, loadExplore } from '@/infra/atoms/groups-atoms'
import { trendingQuery } from '@/infra/atoms/home-atoms'
import { paletteAtom } from '@/infra/atoms/settings-atoms'
import { cardInkShare } from '@/infra/group-card-ink'
import { groupPath } from '@/infra/group-slugs'
import { store } from '@/infra/store'
import { BuryWall } from '@/shared-components/bury-wall'
import { Button, buttonClassName } from '@/shared-components/Button'
import { GroupMark } from '@/shared-components/GroupMark'
import { TextNotice } from '@/shared-components/NoticeDialog'
import { SearchInput } from '@/shared-components/SearchInput'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const DECK = 'grid grid-cols-2 gap-2'
const JOIN = 'h-11 w-full shrink-0 px-0 text-[0.8125rem]'
const CARD_HEIGHT = 'h-[calc(102px+7.25rem)]'
const EAGER = 6
const EXPLORE = ['explore']

type Listed = Omit<TrendingGroup, 'score'>
type Found = { group: Listed; rank?: number }

export function usePhoneGroups() {
  const query = useQuery(trendingQuery)
  const groups = useMemo(() => query.data?.groups.filter((group) => group.public !== false), [query.data])
  return { groups, failed: !!query.error && !query.data, retry: () => void query.refetch() }
}

function useFoundGroups(groups: TrendingGroup[] | undefined, text: string) {
  const q = text.trim().toLowerCase()
  const all = useQuery({ queryKey: EXPLORE, queryFn: loadExplore, enabled: q ? viewerSure : false })
  const found = useMemo(() => {
    const ranked: Found[] = (groups ?? []).map((group, at) => ({ group, rank: at + 1 }))
    if (!q) return ranked
    const names = new Set(ranked.map((one) => one.group.name))
    const rest: Found[] = sortGroups(
      [...(all.data?.yours ?? []), ...(all.data?.discover ?? [])].filter((group) => group.public !== false && !names.has(group.name)),
      'members'
    ).map((group) => ({ group }))
    return [...ranked, ...rest].filter((one) => groupMatches(one.group, q))
  }, [groups, all.data, q])
  const searched = q !== '' && !!groups
  const none = searched && found.length === 0
  return { found, looking: none && all.isPending, broken: searched && !!all.error && !all.data, missed: none && !!all.data, again: () => void all.refetch() }
}

const ignore = () => undefined

function PersonIcon() {
  return (
    <svg aria-hidden viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-[0.6875rem] w-[0.6875rem] shrink-0">
      <rect x="3.5" y="1" width="4" height="4" />
      <path d="M1.5 10.5V7.5h8v3" />
    </svg>
  )
}

function JoinButton({ group, title }: { group: Listed; title: string }) {
  const me = useAtomValue(meAtom)
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        setBusy(false)
        setAsked(false)
      }),
    []
  )
  if (group.mine) {
    return (
      <span
        aria-hidden
        data-joined
        onClick={ignore}
        className={buttonClassName(
          'secondary',
          cn(JOIN, 'cursor-default select-none text-textSecondary hover:border-primaryStroke hover:bg-backgroundSecondary active:scale-100 data-[pressed]:scale-100'),
          'sm'
        )}
      >
        joined
      </span>
    )
  }
  async function join() {
    if (me === null) {
      openAuthDialog('login')
      return
    }
    if (!me || busy || asked) return
    const same = sameAccount()
    setBusy(true)
    const done = await joinGroup(group.name)
    if (!same()) return
    if (done?.pending) setAsked(true)
    else if (done) {
      if (store.get(meAtom) === me) {
        client.setQueryData<Trending>(trendingQuery.queryKey, (old) => old && { ...old, groups: old.groups.map((one) => (one.name === group.name ? { ...one, mine: true } : one)) })
        client.setQueryData<Explore>(EXPLORE, (old) => old && { ...old, discover: old.discover.map((one) => (one.name === group.name ? { ...one, mine: true } : one)) })
      }
      await Promise.all([client.invalidateQueries({ queryKey: trendingQuery.queryKey }), client.invalidateQueries({ queryKey: EXPLORE })])
    }
    setBusy(false)
  }
  const off = busy || asked
  return (
    <Button
      size="sm"
      variant="primary"
      className={cn(JOIN, off && 'cursor-default opacity-50 hover:border-primaryBlue hover:bg-primaryBlue active:scale-100 data-[pressed]:scale-100')}
      aria-label={asked ? `asked to join ${title}` : `join ${title}`}
      aria-disabled={off}
      aria-busy={busy}
      onClick={() => void join()}
    >
      {asked ? 'asked' : 'join'}
    </Button>
  )
}

function GroupCard({ group, rank, eager, shown }: { group: Listed; rank?: number; eager: boolean; shown: boolean }) {
  const { title, tag } = groupWords(group)
  const banner = groupBanner(group.name, group.banner, 'wide')
  const [broken, setBroken] = useState('')
  const palette = useAtomValue(paletteAtom)
  const share = useMemo(() => cardInkShare(group.color, palette), [group.color, palette])
  const label = [`${title}${tag ? ` #${tag}` : ''}`, rank && `no.${rank}`, counted(group.members, 'member', 'members'), group.mine && 'joined', 'open group', group.about]
  const ink = { color: `color-mix(in oklab, ${group.color} ${share}%, rgb(var(--text-primary)))` }
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-t-[3px] border-secondaryStroke bg-backgroundSecondary p-[3px]" style={{ borderTopColor: group.color }}>
      <Link
        id={`home-group-row-${group.name}`}
        to={groupPath(group.name)}
        aria-label={label.filter(Boolean).join(', ')}
        className="group/card block min-w-0 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      >
        <span aria-hidden className="flex h-7 min-w-0 items-baseline gap-1 px-1 leading-7">
          <span className="flex h-7 min-w-0 flex-1 flex-wrap items-baseline gap-x-1 overflow-hidden">
            <span className="max-w-full truncate text-[0.84375rem] font-bold leading-7 tracking-[-0.01em] text-textPrimary group-hover/card:text-primaryBlueHover">{title}</span>
            {tag && <span className="font-code text-[0.6875rem] leading-7 text-textTertiary">#{tag}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-[3px] font-code text-xs font-bold leading-7" style={ink}>
            <PersonIcon />
            {compactCount(group.members)}
          </span>
        </span>
        <span aria-hidden className="relative block h-[92px] overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary group-hover/card:border-primaryBlue">
          {banner && banner.src !== broken ? (
            shown && (
              <img
                src={banner.src}
                srcSet={banner.srcSet}
                sizes="50vw"
                alt=""
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                onError={() => setBroken(banner.src)}
                className="h-full w-full object-cover"
              />
            )
          ) : (
            <BuryWall color={group.color} seed={group.name} className="block h-full w-full" />
          )}
          <span className="absolute bottom-[5px] left-[5px] block h-[38px] w-[38px] overflow-hidden rounded-avatar border bg-backgroundSecondary" style={{ borderColor: group.color }}>
            <GroupMark name={group.name} color={group.color} icon={group.icon} className="h-full w-full" />
          </span>
          {rank && (
            <span className="absolute right-0 top-0 flex h-[1.125rem] items-center border-b border-l border-secondaryStroke bg-background px-[5px] font-code text-[0.625rem]" style={ink}>
              no.{rank}
            </span>
          )}
          <Tooltip content="open group">
            <span data-kind="open" className="absolute bottom-[5px] right-[5px] flex h-5 w-5 items-center justify-center rounded-avatar border border-secondaryStroke bg-background text-textPrimary">
              <RiGlobalLine size={12} />
            </span>
          </Tooltip>
        </span>
        <span aria-hidden className="block h-11 px-1 pt-1.5 text-[0.71875rem] leading-[1.3] text-textSecondary">
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{signPieces(group.about)}</span>
        </span>
      </Link>
      <JoinButton group={group} title={title} />
    </li>
  )
}

export function PhoneGroups({ groups, failed, retry, text, onText }: ReturnType<typeof usePhoneGroups> & { text: string; onText: (text: string) => void }) {
  const [joinError, setJoinError] = useAtom(joinErrorAtom)
  useEffect(() => () => setJoinError(''), [setJoinError])
  const box = useRef<HTMLDivElement>(null)
  const shown = useShownOnce(box)
  const { found, looking, broken, missed, again } = useFoundGroups(groups, text)
  return (
    <div ref={box}>
      <div className="py-2.5">
        <SearchInput
          id="home-groups-search"
          label="search groups"
          named
          value={text}
          onChange={(e) => onText(e.target.value)}
          onClear={() => onText('')}
          maxLength={100}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="bg-backgroundSecondary py-0 max-md:min-h-11 max-md:pl-0"
          inputClassName="h-[calc(2.75rem-2px)] pl-10"
        />
      </div>
      {((!groups && !failed) || looking) && (
        <Skeleton id="home-groups-loading" className={DECK}>
          {Array.from({ length: EAGER }, (_, at) => (
            <Bone key={at} className={cn(CARD_HEIGHT, 'w-full rounded-card')} />
          ))}
        </Skeleton>
      )}
      {failed && <Failed id="home-groups-failed" words="groups did not load" retry={retry} />}
      {found.length > 0 && (
        <ul id="home-groups-list" aria-label="groups" className={DECK}>
          {found.map(({ group, rank }, at) => (
            <GroupCard key={group.name} group={group} rank={rank} eager={at < EAGER} shown={shown} />
          ))}
        </ul>
      )}
      {broken && <Failed id="home-groups-search-failed" words="groups did not load" retry={again} />}
      {(missed || (groups?.length === 0 && !text.trim())) && (
        <p id="home-groups-empty" role="status" className="flex h-16 items-center justify-center rounded-card border border-dashed border-secondaryStroke font-code text-xs text-textTertiary">
          {missed ? 'no groups found' : 'no groups yet'}
        </p>
      )}
      <TextNotice id="groups-join-error" text={joinError} onClose={() => setJoinError('')} />
    </div>
  )
}
