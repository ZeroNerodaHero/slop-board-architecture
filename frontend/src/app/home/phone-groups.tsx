import { RiAddLine, RiGlobalLine, RiLockLine } from '@remixicon/react'
import { useQueryClient } from '@tanstack/react-query'
import { useAtom, useAtomValue } from 'jotai'
import { type ReactNode, type Ref, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { EmptyBand } from '@/app/explore/EmptyBand'
import { EXPLORE, type Held, type Listed, type Row, useGroupLists } from '@/app/home/group-lists'
import { keptTop } from '@/app/home/kept-top'
import { Failed } from '@/app/home/phone-lists'
import { type Explore, groupBanner, groupWords, type Trending } from '@/infra/api'
import { authDialogAtom, meAtom, onAccountLeft, openAuthDialog, sameAccount } from '@/infra/atoms/auth-atoms'
import { joinErrorAtom, joinGroup } from '@/infra/atoms/groups-atoms'
import { trendingQuery, useTrending } from '@/infra/atoms/home-atoms'
import { paletteAtom } from '@/infra/atoms/settings-atoms'
import { cardInkShare } from '@/infra/group-card-ink'
import { groupPath } from '@/infra/group-slugs'
import { store } from '@/infra/store'
import { BuryWall } from '@/shared-components/bury-wall'
import { Button, buttonClassName } from '@/shared-components/Button'
import { GroupMark } from '@/shared-components/GroupMark'
import { lazyPart, PartGate } from '@/shared-components/lazy-part'
import { TextNotice } from '@/shared-components/NoticeDialog'
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { signPieces } from '@/shared-components/direction-marks'
import { useWindowUp } from '@/shared-components/window-hold'
import { KeptWindow } from '@/shared-components/WindowKeeper'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const DECK = 'grid grid-cols-2 gap-2'
const JOIN = 'h-11 w-full shrink-0 px-0 text-[0.8125rem]'
const CARD_HEIGHT = 'h-[calc(102px+7.25rem)]'
const OWN_HEIGHT = 'h-[calc(102px+4.5rem)]'
const FRAME = 'rounded-card border border-t-[3px] border-secondaryStroke bg-backgroundSecondary'
const BLOCK = 'block rounded-control bg-backgroundTertiary'
const BONES = 4
const EAGER = 6
const STEP = 40
const LOWEST_ROW = 200

const MakeGroup = lazyPart(
  () => import('@/shared-components/MakeGroupDialog').then((m) => ({ default: m.MakeGroupDialog })),
  ({ onClose }) => onClose()
)

export function usePhoneGroups() {
  const { data, failed, retry } = useTrending()
  const groups = useMemo(() => data?.groups.filter((group) => group.public !== false), [data])
  return { groups, failed, retry }
}

function useSeen(box: RefObject<HTMLElement | null>, letGo: (none: null) => void): boolean {
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new IntersectionObserver((all) => {
      if (all.at(-1)?.isIntersecting) setSeen(true)
      else letGo(null)
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [box, letGo])
  return seen
}

function useRoom(top: number) {
  const [room, setRoom] = useState(() => STEP + 2 * Math.ceil(top / LOWEST_ROW))
  const last = useCallback((el: HTMLLIElement) => {
    const watch = new IntersectionObserver((all) => all.some((one) => one.isIntersecting) && setRoom((was) => was + STEP), {
      root: el.closest('[role="tabpanel"]'),
      rootMargin: '0px 0px 200% 0px'
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return { room, last }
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

function JoinButton({ group, title, onJoin }: { group: Listed; title: string; onJoin: () => void }) {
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
    onJoin()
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

function GroupCard({ ref, group, rank, eager, shown, onJoin }: Row & { ref?: Ref<HTMLLIElement>; eager: boolean; shown: boolean; onJoin?: (name: string) => void }) {
  const { title, tag } = groupWords(group)
  const banner = groupBanner(group.name, group.banner, 'wide')
  const [broken, setBroken] = useState('')
  const palette = useAtomValue(paletteAtom)
  const share = useMemo(() => cardInkShare(group.color, palette), [group.color, palette])
  const kind = group.public === false ? 'private group' : 'open group'
  const Kind = group.public === false ? RiLockLine : RiGlobalLine
  const label = [`${title}${tag ? ` #${tag}` : ''}`, rank && `no.${rank}`, counted(group.members, 'member', 'members'), group.mine && 'joined', kind, group.about]
  const ink = { color: `color-mix(in oklab, ${group.color} ${share}%, rgb(var(--text-primary)))` }
  return (
    <li ref={ref} className={cn(FRAME, 'flex min-w-0 flex-col p-[3px]')} style={{ borderTopColor: group.color }}>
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
          <Tooltip content={kind}>
            <span data-kind={group.public === false ? 'private' : 'open'} className="absolute bottom-[5px] right-[5px] flex h-5 w-5 items-center justify-center rounded-avatar border border-secondaryStroke bg-background text-textPrimary">
              <Kind size={12} />
            </span>
          </Tooltip>
        </span>
        <span aria-hidden className="block h-11 px-1 pt-1.5 text-[0.71875rem] leading-[1.3] text-textSecondary">
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{signPieces(group.about)}</span>
        </span>
      </Link>
      {onJoin && <JoinButton group={group} title={title} onJoin={() => onJoin(group.name)} />}
    </li>
  )
}

function CreateTile({ full, onMake }: { full: { made: number; cap: number } | null; onMake: () => void }) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        id="home-groups-create"
        disabled={!!full}
        aria-describedby={full ? 'home-groups-made' : undefined}
        onPointerDown={() => void MakeGroup.load().catch(ignore)}
        onClick={onMake}
        className={cn(
          FRAME,
          OWN_HEIGHT,
          'relative flex w-full flex-col items-center justify-center gap-2 text-[0.84375rem] font-bold tracking-[-0.01em] text-textPrimary',
          'transition-[border-color,transform] duration-100 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100',
          'disabled:cursor-not-allowed disabled:text-textTertiary disabled:hover:border-secondaryStroke disabled:active:scale-100'
        )}
      >
        <RiAddLine aria-hidden size={28} />
        create group
        {full && (
          <span id="home-groups-made" className="absolute inset-x-0 bottom-3 font-code text-[0.6875rem] font-normal text-textTertiary">
            {full.made} of {full.cap} made
          </span>
        )}
      </button>
    </li>
  )
}

function Bones({ count, join = false }: { count: number; join?: boolean }) {
  return Array.from({ length: count }, (_, at) => (
    <li key={at} aria-hidden data-bone className={cn(FRAME, join ? CARD_HEIGHT : OWN_HEIGHT, 'min-w-0 p-[3px]')}>
      <span className="block animate-pulse motion-reduce:animate-none">
        <span className="flex h-7 items-center justify-between gap-3 px-1">
          <span className={cn(BLOCK, 'h-3 w-3/5')} />
          <span className={cn(BLOCK, 'h-3 w-6 shrink-0')} />
        </span>
        <span className="relative block h-[92px] rounded-card bg-backgroundTertiary">
          <span className="absolute bottom-[5px] left-[5px] block h-[38px] w-[38px] rounded-avatar border border-secondaryStroke bg-backgroundSecondary" />
        </span>
        <span className="flex h-11 flex-col gap-1.5 px-1 pt-2">
          <span className={cn(BLOCK, 'h-2.5 w-full')} />
          <span className={cn(BLOCK, 'h-2.5 w-2/3')} />
        </span>
        {join && <span className={cn(BLOCK, 'h-11 w-full')} />}
      </span>
    </li>
  ))
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="pb-5 last:pb-0">
      <h2 id={id} className={cn(SECTION_TITLE, OFFLINE_LINE, 'mb-2.5 w-fit text-sm bubble:before:hidden')}>
        {title}
      </h2>
      {children}
    </section>
  )
}

function useMakeGroup({ sure, full }: { sure: boolean; full: boolean }, onLateError: (text: string) => void) {
  const me = useAtomValue(meAtom)
  const login = useAtomValue(authDialogAtom)
  const show = useContext(KeptWindow)
  const here = useWindowUp()
  const wished = useRef(false)
  const open = () => {
    const close = () => show('make-group', null)
    show(
      'make-group',
      <PartGate>
        <MakeGroup onClose={close} onLateError={(text) => here.current && onLateError(text)} />
      </PartGate>
    )
  }
  useEffect(() => {
    if (!wished.current || login !== null || me === undefined || (me && !sure)) return
    wished.current = false
    if (me && !full) open()
  })
  return () => {
    if (me) return open()
    if (me === undefined) return
    wished.current = true
    openAuthDialog('login')
  }
}

export function PhoneGroups({ groups, failed, retry, restore }: ReturnType<typeof usePhoneGroups> & { restore: boolean }) {
  const [joinError, setJoinError] = useAtom(joinErrorAtom)
  useEffect(() => () => setJoinError(''), [setJoinError])
  const box = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<Held | null>(null)
  useLayoutEffect(() => onAccountLeft(() => setHeld(null)), [])
  const shown = useSeen(box, setHeld)
  const lists = useGroupLists({ trending: groups, trendingFailed: failed, seen: shown, held })
  const { yours, discover } = lists
  const { room, last } = useRoom(restore ? keptTop('groups') : 0)
  const make = useMakeGroup({ sure: lists.sure, full: !!lists.full }, setJoinError)
  const cards = (rows: Row[], onJoin?: (name: string) => void) =>
    rows.map(({ group, rank }, at) => (
      <GroupCard key={group.name} ref={onJoin && at === room - 1 && discover.length > room ? last : undefined} group={group} rank={rank} eager={at < EAGER} shown={shown} onJoin={onJoin} />
    ))
  return (
    <div ref={box} className="pt-2.5">
      <Part id="home-groups-yours-title" title="yours">
        <ul id="home-groups-yours" aria-labelledby="home-groups-yours-title" aria-busy={lists.yoursWait || undefined} className={DECK}>
          <CreateTile full={lists.full} onMake={make} />
          {cards(yours.map((group) => ({ group })))}
          {lists.yoursWait && <Bones count={lists.yoursBones} />}
          {lists.yoursFailed && (
            <li id="home-groups-yours-failed" className={cn(OWN_HEIGHT, 'flex flex-col items-center justify-center gap-2 px-2 text-center text-sm text-textSecondary')}>
              groups did not load
              <Button size="sm" onClick={lists.again}>
                try again
              </Button>
            </li>
          )}
        </ul>
      </Part>
      <Part id="home-groups-discover-title" title="discover">
        {lists.discoverWaits ? (
          <Skeleton id="home-groups-loading">
            <ul className={DECK}>
              <Bones count={BONES} join />
            </ul>
          </Skeleton>
        ) : lists.discoverFailed ? (
          <Failed
            id="home-groups-failed"
            words="groups did not load"
            retry={() => {
              retry()
              lists.again()
            }}
          />
        ) : discover.length > 0 ? (
          <ul id="home-groups-list" aria-labelledby="home-groups-discover-title" className={DECK}>
            {cards(discover.slice(0, room), (name) => setHeld(lists.hold(name)))}
          </ul>
        ) : (
          <EmptyBand id="home-groups-empty" centered line="no more groups yet" />
        )}
      </Part>
      <TextNotice id="groups-join-error" text={joinError} onClose={() => setJoinError('')} />
    </div>
  )
}
