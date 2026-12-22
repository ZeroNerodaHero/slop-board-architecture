import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAtom, useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardColor, useBoards } from '@/app/board/data'
import { LEDGER, Sum } from '@/app/home/phone-bulletin'
import { UNFILED } from '@/app/home/treemap'
import type { Board } from '@/contracts/model'
import { groupWords, type TrendingGroup } from '@/infra/api'
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms'
import { joinErrorAtom, joinGroup } from '@/infra/atoms/groups-atoms'
import { homeGroups } from '@/infra/atoms/home-atoms'
import { groupPath } from '@/infra/group-slugs'
import { Button, buttonClassName } from '@/shared-components/Button'
import { GroupMark } from '@/shared-components/GroupMark'
import { TextNotice } from '@/shared-components/NoticeDialog'
import { SearchInput } from '@/shared-components/SearchInput'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const PEOPLE_POLL_MS = 10_000
const ROW_FOCUS = 'rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const JOIN = 'h-11 w-[72px] shrink-0 px-0 text-[13px]'

function filed(boards: readonly Board[]): [string, Board[]][] {
  const groups = new Map<string, Board[]>()
  for (const board of boards) {
    const name = board.category?.trim() || UNFILED
    groups.set(name, [...(groups.get(name) ?? []), board])
  }
  return [...groups]
}

function Failed({ id, words, retry }: { id: string; words: string; retry: () => void }) {
  return (
    <div id={id} aria-live="polite" className="flex h-72 flex-col items-center justify-center gap-3 text-center">
      <p className="text-textSecondary">{words}</p>
      <Button size="sm" onClick={retry}>
        try again
      </Button>
    </div>
  )
}

function RowBones({ id, className }: { id: string; className: string }) {
  return (
    <Skeleton id={id} className="flex flex-col gap-2 pt-2">
      {Array.from({ length: 10 }, (_, at) => (
        <Bone key={at} className={cn('w-full rounded-card', className)} />
      ))}
    </Skeleton>
  )
}

export function PhoneBoards() {
  const { data, failure, retry } = useBoards()
  const groups = useMemo(() => filed(data?.boards ?? []), [data])
  if (!data) return failure ? <Failed id="home-boards-failed" words="boards did not load" retry={() => void retry()} /> : <RowBones id="home-boards-loading" className="h-11" />
  return (
    <>
      {groups.map(([name, boards]) => (
        <section key={name} aria-label={name}>
          <h2 className="flex h-7 items-end border-b border-secondaryStroke px-0.5 pb-[5px] font-code text-[10px] leading-[13px] tracking-[0.06em] text-textTertiary">{name}</h2>
          <ul>
            {boards.map((board) => (
              <li key={board.slug} className="border-b border-primaryStroke">
                <Link
                  to={`/board/${board.slug}`}
                  aria-label={`/${board.slug}/ ${counted(board.threads, 'thread', 'threads')}`}
                  className={cn('flex h-[51px] items-center gap-2.5 px-0.5', ROW_FOCUS)}
                >
                  <span className="min-w-[70px] shrink-0 font-code text-[13px] font-semibold" style={{ color: boardColor(board.hue) }}>
                    /{board.slug}/
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-textSecondary">{board.title}</span>
                  <span className="shrink-0 font-code text-xs text-textTertiary">
                    <b className="font-semibold text-textPrimary">{compactCount(board.threads)}</b> thr
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className={LEDGER}>
        <Sum value={data.totals.posts} word="posts" />
        <Sum value={data.totals.threads} word="threads" />
        <Sum value={data.totals.images} word="images" />
        <Sum value={data.boards.length} word="boards" />
        <Sum value={data.totals.archived} word="archived" />
      </div>
    </>
  )
}

export function usePhoneGroups() {
  const query = useQuery({ queryKey: ['trending'], queryFn: homeGroups, refetchInterval: PEOPLE_POLL_MS })
  const groups = useMemo(() => query.data?.groups.filter((group) => group.public !== false), [query.data])
  return { groups, failed: !!query.error && !query.data, retry: () => void query.refetch() }
}

function JoinButton({ group, title }: { group: TrendingGroup; title: string }) {
  const me = useAtomValue(meAtom)
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  if (group.mine) {
    return (
      <span aria-hidden className={buttonClassName('secondary', cn(JOIN, 'pointer-events-none relative'), 'sm')}>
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
    <Button size="sm" className={cn(JOIN, 'relative z-10')} aria-label={asked ? `asked to join ${title}` : `join ${title}`} disabled={busy || asked} aria-busy={busy} onClick={() => void join()}>
      {asked ? 'asked' : 'join'}
    </Button>
  )
}

function GroupRow({ group }: { group: TrendingGroup }) {
  const { title, tag } = groupWords(group)
  const members = counted(group.members, 'member', 'members')
  return (
    <li className="relative flex h-[60px] items-center gap-2.5 border-b border-primaryStroke">
      <Link
        id={`home-group-row-${group.name}`}
        to={groupPath(group.name)}
        aria-label={`${title}, ${members}${group.mine ? ', joined' : ''}`}
        className={cn('absolute inset-0', ROW_FOCUS)}
      />
      <GroupMark name={group.name} color={group.color} icon={group.icon} className="h-9 w-9 rounded-avatar border border-secondaryStroke" />
      <span aria-hidden className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1 text-sm font-semibold leading-[18px] text-textPrimary">
          <span className="truncate">{title}</span>
          {tag && <span className="shrink-0 font-code text-xs font-normal text-textTertiary">#{tag}</span>}
        </span>
        <span className="block truncate text-xs leading-4 text-textSecondary">{members}</span>
      </span>
      <JoinButton group={group} title={title} />
    </li>
  )
}

export function PhoneGroups({ groups, failed, retry }: ReturnType<typeof usePhoneGroups>) {
  const [text, setText] = useState('')
  const [joinError, setJoinError] = useAtom(joinErrorAtom)
  useEffect(() => () => setJoinError(''), [setJoinError])
  const asked = text.trim().toLowerCase()
  const found = (groups ?? []).filter((group) => {
    const { title, tag } = groupWords(group)
    return `${title} ${tag ? `#${tag}` : ''} ${group.name}`.toLowerCase().includes(asked)
  })
  return (
    <>
      <h2 className="flex h-10 items-center gap-1 px-0.5 font-code text-[11px] text-textTertiary">
        <b className="font-semibold text-textPrimary">trending groups</b>
        {groups && <span>· {found.length}</span>}
      </h2>
      <SearchInput
        id="home-groups-find"
        label="find a group"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onClear={() => setText('')}
        maxLength={100}
        autoComplete="off"
        className="mb-2.5 bg-backgroundSecondary max-md:min-h-11"
      />
      {!groups && !failed && <RowBones id="home-groups-loading" className="h-[52px]" />}
      {failed && <Failed id="home-groups-failed" words="groups did not load" retry={retry} />}
      {found.length > 0 && (
        <ul id="home-groups-list" aria-label="trending groups">
          {found.map((group) => (
            <GroupRow key={group.name} group={group} />
          ))}
        </ul>
      )}
      {groups && found.length === 0 && (
        <p id="home-groups-empty" className="flex h-16 items-center justify-center rounded-card border border-dashed border-secondaryStroke font-code text-xs text-textTertiary">
          {asked ? 'no groups match' : 'no groups yet'}
        </p>
      )}
      <TextNotice id="groups-join-error" text={joinError} onClose={() => setJoinError('')} />
    </>
  )
}
