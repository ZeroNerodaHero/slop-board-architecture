import { RiCheckLine, RiUserAddLine, RiUserFollowLine } from '@remixicon/react'
import { useQueryClient } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardColor } from '@/app/board/data'
import { CARD_MARK, Marked } from '@/app/search/Marked'
import { groupWords } from '@/infra/api'
import { meAtom, onAccountLeft, openAuthDialog, sameAccount } from '@/infra/atoms/auth-atoms'
import { joinErrorAtom, joinGroup } from '@/infra/atoms/groups-atoms'
import { trendingQuery } from '@/infra/atoms/home-atoms'
import { paletteAtom } from '@/infra/atoms/settings-atoms'
import { markFoundGroup } from '@/infra/found-marks'
import { FRIEND_WORDS, type FriendState, SMALL_FRIEND_WORDS } from '@/infra/friend-words'
import { cardInkShare } from '@/infra/group-card-ink'
import { groupPath } from '@/infra/group-slugs'
import type { FoundBoard, FoundGroup, FoundKind, FoundPerson } from '@/infra/site-search'
import { store } from '@/infra/store'
import { Face } from '@/shared-components/Face'
import { GroupMark } from '@/shared-components/GroupMark'
import { TextNotice } from '@/shared-components/NoticeDialog'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { Tooltip } from '@/shared-components/Tooltip'
import { useFriendship } from '@/shared-components/useFriendship'
import { cn } from '@/utils/cn'
import { compactCount } from '@/utils/count'
import { HIDE_BARS } from '@/utils/hide-bars'

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const BOX = 'rounded-card border border-primaryStroke bg-backgroundSecondary'
const ROW = 'border-b border-primaryStroke'
const PILL =
  'flex items-center justify-center gap-1 whitespace-nowrap rounded-control border border-transparent font-code transition-[transform,opacity] duration-100 motion-reduce:transition-none'
const PRESSED =
  'group-active/act:scale-[0.94] motion-reduce:group-active/act:scale-100 group-focus-visible/act:outline group-focus-visible/act:outline-2 group-focus-visible/act:outline-offset-2 group-focus-visible/act:outline-primaryBlue'
const QUIET = 'border-primaryStroke bg-backgroundSecondary text-textPrimary group-hover/act:border-secondaryStroke'
const STRONG = 'bg-primaryBlue font-semibold text-background group-hover/act:bg-primaryBlueHover'
const WAITING = 'border-dashed border-secondaryStroke text-textSecondary'

type Shape = 'tile' | 'box' | 'row'

const PILL_SIZE = { tile: 'h-[26px] w-[88px] text-[10.5px]', box: 'h-8 w-full text-xs', row: 'h-8 w-full text-xs' }

function Strip({ name, words, className, children }: { name: string; words: string; className?: string; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (list.current) list.current.scrollLeft = 0
  }, [words])
  return (
    <section aria-label={name} data-found={name} className="relative">
      <ul ref={list} data-strip="" className={cn('flex gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain px-4', HIDE_BARS, className)}>
        {children}
      </ul>
      <span aria-hidden data-strip-edge="" className="absolute inset-y-0 left-0 w-4 touch-pan-y" />
    </section>
  )
}

const leftOut = ({ items, more, total = 0 }: FoundKind<unknown>) => (more ? Math.max(0, total - items.length) : 0)

function More({ count, className }: { count: number; className: string }) {
  if (count === 0) return null
  return <li className={cn('flex shrink-0 items-center justify-center font-code text-xs text-textSecondary', className)}>+{compactCount(count)}</li>
}

const RING: Partial<Record<FriendState, string>> = { friends: 'border-primaryBlue', sent: 'border-dashed border-textTertiary', added: 'border-dashed border-textTertiary' }
const FRIEND_LOOK: Partial<Record<FriendState, string>> = { asked: STRONG, sent: WAITING, added: WAITING }

function FriendAct({ person, shape, friendship }: { person: FoundPerson; shape: Shape; friendship: ReturnType<typeof useFriendship> }) {
  const { me, guest, state, busy, toggle } = friendship
  const slot = cn('flex h-11 shrink-0 items-center justify-center', shape === 'tile' ? 'w-full' : 'w-[104px]')
  if (me === person.name || state === 'friends') {
    return (
      <span data-friend={me === person.name ? 'you' : state} className={slot}>
        <span className={cn(PILL, PILL_SIZE[shape], me === person.name ? 'text-textTertiary' : 'text-primaryBlue')}>
          {me === person.name ? (
            'you'
          ) : (
            <>
              <RiUserFollowLine aria-hidden size={12} />
              {SMALL_FRIEND_WORDS.friends}
            </>
          )}
        </span>
      </span>
    )
  }
  const now = guest ? 'none' : state
  const adds = now === 'none' || now === 'unknown'
  return (
    <Tooltip content={now === 'sent' ? FRIEND_WORDS.sent.act : null}>
      <button
        type="button"
        data-friend={now}
        aria-label={FRIEND_WORDS[now].about(person.name)}
        aria-busy={busy}
        onClick={(e) => (guest ? openAuthDialog('login') : void toggle(e.nativeEvent))}
        className={cn(slot, 'group/act rounded-control outline-none')}
      >
        <span className={cn(PILL, PRESSED, PILL_SIZE[shape], FRIEND_LOOK[now] ?? QUIET, busy && 'opacity-40')}>
          {adds && <RiUserAddLine aria-hidden size={12} />}
          {SMALL_FRIEND_WORDS[now]}
        </span>
      </button>
    </Tooltip>
  )
}

function Person({ person, words, shape }: { person: FoundPerson; words: string; shape: Shape }) {
  const friendship = useFriendship({ name: person.name, added: person.following, addedYou: person.added_you })
  const tile = shape === 'tile'
  return (
    <li className={cn('flex items-center', tile ? 'w-[92px] shrink-0 flex-col' : 'gap-2 py-1.5 pl-1.5 pr-2', shape === 'box' && BOX, shape === 'row' && ROW)}>
      <ProfileLink
        person={person}
        className={cn('flex min-w-0 items-center rounded-card', tile ? 'w-full flex-col gap-[3px] px-0.5 pt-1 hover:bg-backgroundSecondary' : 'flex-1 gap-2.5 p-0.5', FOCUS)}
      >
        <span className={cn('block h-[60px] w-[60px] shrink-0 rounded-avatar border-2 p-0.5', (friendship.guest ? undefined : RING[friendship.state]) ?? 'border-transparent')}>
          <Face name={person.name} version={person.avatar} className="block h-[52px] w-[52px] border-0 bg-backgroundTertiary" />
        </span>
        <span className={cn('flex max-w-full items-center gap-[3px] font-semibold text-textPrimary', tile ? 'text-[12.5px] leading-4' : 'min-w-0 text-[15px] leading-5')}>
          <Marked text={person.name} words={words} mark={CARD_MARK} className="min-w-0 truncate px-0.5" />
          {person.oauth_verified && <OAuthMark size={13} />}
        </span>
      </ProfileLink>
      <FriendAct person={person} shape={shape} friendship={friendship} />
    </li>
  )
}

export function FoundPeople({ people, words, rows }: { people: FoundKind<FoundPerson>; words: string; rows: boolean }) {
  const more = leftOut(people)
  const lone = people.items.length === 1 && more === 0
  const draw = (shape: Shape) => people.items.map((person) => <Person key={person.name} person={person} words={words} shape={shape} />)
  if (lone || rows) {
    return (
      <section aria-label="people" data-found="people" className="px-3 py-1">
        <ul>
          {draw(lone ? 'box' : 'row')}
          <More count={more} className="h-11" />
        </ul>
      </section>
    )
  }
  return (
    <Strip name="people" words={words}>
      {draw('tile')}
      <More count={more} className="mt-1 h-[60px] w-[60px] rounded-avatar border border-dashed border-secondaryStroke" />
    </Strip>
  )
}

function useJoin(group: FoundGroup) {
  const me = useAtomValue(meAtom)
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  const [failed, setFailed] = useState('')
  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        setBusy(false)
        setAsked(false)
      }),
    []
  )
  async function join() {
    if (me === null) return openAuthDialog('login')
    if (!me || busy || asked) return
    const same = sameAccount()
    setBusy(true)
    const done = await joinGroup(group.name, group.title)
    if (!same()) return
    setBusy(false)
    if (!done) {
      setFailed(store.get(joinErrorAtom))
      store.set(joinErrorAtom, '')
    } else if (done.pending) setAsked(true)
    else {
      markFoundGroup(group.name, true)
      for (const queryKey of [trendingQuery.queryKey, ['explore']]) void client.invalidateQueries({ queryKey })
    }
  }
  return { busy, asked, failed, join, heard: () => setFailed('') }
}

function JoinAct({ group, title }: { group: FoundGroup; title: string }) {
  const { busy, asked, failed, join, heard } = useJoin(group)
  const slot = 'flex h-11 w-[76px] shrink-0 items-center justify-center'
  if (group.mine) {
    return (
      <span data-join="in" className={slot}>
        <span className={cn(PILL, PILL_SIZE.box, 'text-increaseInk')}>in</span>
      </span>
    )
  }
  return (
    <>
      <button
        type="button"
        data-join={asked ? 'asked' : 'join'}
        aria-label={asked ? `asked to join ${title}` : `join ${title}`}
        aria-disabled={busy || asked}
        aria-busy={busy}
        onClick={() => void join()}
        className={cn(slot, 'group/act rounded-control outline-none')}
      >
        <span className={cn(PILL, !asked && PRESSED, PILL_SIZE.box, asked ? WAITING : STRONG, busy && 'opacity-40')}>{asked ? 'asked' : 'join'}</span>
      </button>
      <TextNotice id="search-join-error" text={failed} onClose={heard} />
    </>
  )
}

function Group({ group, words, shape }: { group: FoundGroup; words: string; shape: Shape }) {
  const { title, tag } = groupWords(group)
  const palette = useAtomValue(paletteAtom)
  const share = useMemo(() => cardInkShare(group.color, palette), [group.color, palette])
  const box = shape === 'box'
  const facts = group.members === undefined ? '' : `${compactCount(group.members)} ${group.members === 1 ? 'member' : 'members'}`
  return (
    <li className={cn('flex items-center', box ? cn(BOX, 'min-h-[108px] pr-3') : shape === 'row' ? ROW : 'w-[216px] shrink-0')}>
      <Link
        to={groupPath(group.name)}
        className={cn(
          'flex min-w-0 flex-1 items-center rounded-card',
          box ? 'gap-3.5 p-3' : 'h-[88px] gap-2.5 py-2 pl-2 pr-2.5',
          shape === 'tile' && cn(BOX, 'hover:border-secondaryStroke'),
          FOCUS
        )}
      >
        <span className={cn('relative block shrink-0 rounded-card border-2 p-0.5', box ? 'h-20 w-20' : 'h-14 w-14')} style={{ borderColor: group.color }}>
          <GroupMark name={group.name} color={group.color} icon={group.icon} className="block h-full w-full rounded-[calc(var(--r-card)-4px)]" />
          {group.mine && (
            <Tooltip content="in">
              <span
                role="img"
                aria-label="in"
                data-in=""
                className={cn(
                  'absolute -bottom-1.5 -right-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-avatar border-2 bg-increase text-background',
                  shape === 'row' ? 'border-background' : 'border-backgroundSecondary'
                )}
              >
                <RiCheckLine aria-hidden size={11} />
              </span>
            </Tooltip>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <Marked
            text={title}
            words={words}
            mark={CARD_MARK}
            className={cn('line-clamp-2 font-semibold text-textPrimary [overflow-wrap:anywhere]', box ? 'text-base leading-5' : 'text-[13.5px] leading-[17px]')}
          />
          <span className={cn('block truncate font-code text-textTertiary', box ? 'text-[11.5px] leading-[18px]' : 'text-[10.5px] leading-[15px]')}>
            {tag && (
              <span style={{ color: `color-mix(in oklab, ${group.color} ${share}%, rgb(var(--text-primary)))` }}>
                <Marked text={`#${tag}`} words={words} mark={CARD_MARK} />
              </span>
            )}
            {tag && facts && ' · '}
            {facts}
          </span>
          <Marked text={group.line} words={words} mark={CARD_MARK} className={cn('text-textSecondary', box ? 'line-clamp-3 text-[13px] leading-[18px]' : 'block truncate text-xs')} />
        </span>
      </Link>
      {box && <JoinAct group={group} title={title} />}
    </li>
  )
}

export function FoundGroups({ groups, words, rows }: { groups: FoundKind<FoundGroup>; words: string; rows: boolean }) {
  const more = leftOut(groups)
  const lone = groups.items.length === 1 && more === 0
  const draw = (shape: Shape) => groups.items.map((group) => <Group key={group.name} group={group} words={words} shape={shape} />)
  if (lone || rows) {
    return (
      <section aria-label="groups" data-found="groups" className="px-3 py-1">
        <ul>
          {draw(lone ? 'box' : 'row')}
          <More count={more} className="h-11" />
        </ul>
      </section>
    )
  }
  return (
    <Strip name="groups" words={words} className="py-1">
      {draw('tile')}
      <More count={more} className="h-[88px] w-[52px] rounded-card border border-dashed border-secondaryStroke" />
    </Strip>
  )
}

export function FoundBoards({ boards, words }: { boards: FoundKind<FoundBoard>; words: string }) {
  return (
    <Strip name="boards" words={words} className="gap-1.5 py-1">
      {boards.items.map(({ slug, title, hue }) => (
        <li key={slug} className="shrink-0">
          <Link
            to={`/board/${slug}`}
            className={cn('flex h-11 max-w-[17rem] items-center gap-2 rounded-control border border-primaryStroke bg-backgroundSecondary pl-3 pr-3.5 text-[13px] text-textSecondary hover:border-secondaryStroke', FOCUS)}
          >
            <span aria-hidden className="h-2 w-2 shrink-0" style={{ backgroundColor: boardColor(hue) }} />
            <span className="max-w-[70%] shrink-0 truncate font-code" style={{ color: boardColor(hue) }}>
              /<Marked text={slug} words={words.replaceAll('/', ' ')} mark={CARD_MARK} />/
            </span>
            <Marked text={title} words={words} mark={CARD_MARK} className="min-w-0 truncate" />
          </Link>
        </li>
      ))}
    </Strip>
  )
}
