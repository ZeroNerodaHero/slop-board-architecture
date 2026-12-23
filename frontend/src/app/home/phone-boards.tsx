import { type CSSProperties, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { useBoards, useEveryBoardThreads } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useFilters } from '@/app/board/prefs'
import { allowedCards, type Latest, latestOf } from '@/app/home/board-latest'
import { BoardPicture, usePictureRound } from '@/app/home/board-picture'
import { keepBoard, keptBoard } from '@/app/home/kept-board'
import { useShownOnce } from '@/app/home/page-shown'
import { Failed } from '@/app/home/phone-lists'
import { place, tiles, totalRows, useWidth } from '@/app/home/side'
import { bigTiles, countRoom, fit, grouped, keptTiles, type Listed, PHONE, PHONE_GAP, PHONE_HEIGHT, PHONE_TILE_GAP, type Rect, slugSize, type Tile, W } from '@/app/home/treemap'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { Board } from '@/contracts/model'
import { useReducedMotion } from '@/infra/mobile'
import { Button, buttonClassName } from '@/shared-components/Button'
import { GeneratedAvatar } from '@/shared-components/GeneratedAvatar'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const MONO = 'font-code text-[10.5px] leading-[14px] text-textTertiary'
const TILE =
  'group absolute block scroll-mb-20 overflow-hidden rounded-card border bg-[hsl(var(--h)_33%_18%)] text-left font-code text-[hsl(var(--h)_66%_65%)] outline-none hover:border-[hsl(var(--h)_66%_65%)] focus-visible:border-[hsl(var(--h)_66%_65%)]'
const FAINT =
  'absolute inset-0 opacity-30 [-webkit-mask-image:linear-gradient(to_bottom,#000_25%,transparent_88%)] [mask-image:linear-gradient(to_bottom,#000_25%,transparent_88%)] group-hover:opacity-[0.44]'
const STUCK =
  "sticky bottom-[env(safe-area-inset-bottom)] bg-background pt-1 after:absolute after:inset-x-0 after:top-full after:h-[env(safe-area-inset-bottom)] after:bg-background after:content-['']"

function shrunk<T>(box: Rect<T>, by: number): CSSProperties {
  return place({ ...box, w: box.w - by, h: box.h - by })
}

function BoardTile({ box, big, board, latest, near, picked, onPick, round }: { box: Rect<Tile>; big: boolean; board: Tile; latest: Latest | null; near: boolean; picked: boolean; onPick: () => void; round: number }) {
  const w = box.w - PHONE_TILE_GAP
  const count = Math.max(20, countRoom(w, box.h - PHONE_TILE_GAP, board))
  return (
    <button
      type="button"
      data-board={board.slug}
      aria-label={`/${board.slug}/ ${counted(board.threads, 'thread', 'threads')}`}
      aria-pressed={picked}
      onClick={onPick}
      className={cn(TILE, picked ? 'border-primaryBlue' : 'border-transparent')}
      style={{ ...shrunk(box, PHONE_TILE_GAP), '--h': board.hue } as CSSProperties}
    >
      {near && !!latest?.images.length && (
        <span aria-hidden className={FAINT}>
          <BoardPicture srcs={latest.images} round={round} side={320} near={near} mark={null} still />
        </span>
      )}
      <span aria-hidden className="absolute right-[8px] top-[6px] text-right font-bold leading-none" style={{ fontSize: big ? 30 : `min(1.25rem, ${count}px)` }}>
        {compactCount(board.threads)}
        {big && <span className="mt-[4px] block text-[9.5px] font-normal leading-none text-[hsl(var(--h)_14%_70%)]">{board.threads === 1 ? 'thread' : 'threads'}</span>}
      </span>
      <span aria-hidden className="absolute bottom-[7px] left-[8px] right-[6px] leading-[1.1]" style={{ fontSize: slugSize(w, board.slug) }}>
        {big && <span className="mb-[4px] block truncate font-sans text-[11px] leading-[1.2] text-white/80">{latest?.words ?? '\u00a0'}</span>}
        <span className="block truncate">/{board.slug}/</span>
      </span>
    </button>
  )
}

type MapProps = {
  groups: Listed[]
  boards: Map<string, Board>
  latest: Map<string, Latest | null>
  near: boolean
  picked: string
  onPick: (slug: string) => void
  round: number
}

function BoardMap({ groups, boards, latest, near, picked, onPick, round }: MapProps) {
  const map = useRef<HTMLDivElement>(null)
  const width = useWidth(map) || W
  const laid = useMemo(() => fit(groups, width + PHONE_GAP, PHONE), [groups, width])
  const big = useMemo(() => bigTiles(laid.groups), [laid])
  return (
    <div ref={map} id="home-boards-map" className="relative w-full overflow-hidden" style={{ height: laid.h - PHONE_GAP }}>
      {laid.groups.map((group) => (
        <section
          key={group.name}
          aria-label={group.name}
          className="absolute flex flex-col rounded-card border border-primaryStroke bg-backgroundSecondary px-[2px] pb-[2px]"
          style={shrunk({ ...group, item: group.name }, PHONE_GAP)}
        >
          <span aria-hidden className="h-[18px] shrink-0 truncate px-[4px] font-code text-[10px] leading-[18px] text-textTertiary">
            {group.name}
          </span>
          <div className="relative min-h-0 flex-1">
            {group.boards.map((box) => (
              <BoardTile
                key={box.item.slug}
                box={box}
                big={big.has(box.item.slug)}
                board={boards.get(box.item.slug) ?? box.item}
                latest={latest.get(box.item.slug) ?? null}
                near={near}
                picked={box.item.slug === picked}
                onPick={() => onPick(box.item.slug)}
                round={round}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function PeekPicture({ latest, near, round }: { latest: Latest | null; near: boolean; round: number }) {
  const thread = latest?.thread
  const still = useReducedMotion()
  const own = thread?.thumb ? [thread.thumb] : []
  const srcs = thread?.thumb && !thread.video ? (latest?.images ?? own) : own
  return (
    <span className="relative block h-[52px] w-[52px] max-[359px]:h-10 max-[359px]:w-10 shrink-0 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary">
      {thread && (
        <BoardPicture
          key={thread.slug}
          srcs={srcs}
          round={round}
          side={160}
          mark="sm"
          still={still}
          video={thread.video}
          near={near}
          spare={thread.video ? <LeadThumb src={null} video mark="sm" /> : <GeneratedAvatar name={`no.${thread.opNum}`} className="h-full w-full rounded-none border-0" />}
        />
      )}
    </span>
  )
}

function PeekWords({ board, latest, waiting, none }: { board: Board; latest: Latest | null; waiting: boolean; none: string }) {
  const thread = latest?.thread
  return (
    <span className="min-w-0 flex-1">
      <span aria-live="polite" className="block">
        <span className={cn('block truncate', MONO)}>latest in /{board.slug}/</span>
        {waiting ? <Bone className="my-0.5 h-4 w-4/5" /> : <span className="mt-0.5 block truncate text-sm font-semibold leading-[18px] text-textPrimary">{latest?.words ?? none}</span>}
      </span>
      <span className={cn('mt-0.5 block h-3.5 truncate', MONO)}>
        {thread && (
          <>
            no.{thread.opNum} · {compactCount(thread.replies)} {thread.replies === 1 ? 'reply' : 'replies'} · <Ago short at={thread.createdAt} />
          </>
        )}
      </span>
    </span>
  )
}

type PeekProps = {
  board: Board
  latest: Latest | null
  near: boolean
  settled: boolean
  hidden: boolean
  failed: boolean
  retry: () => void
  round: number
}

function Peek({ board, latest, near, settled, hidden, failed, retry, round }: PeekProps) {
  const waiting = !latest && board.threads > 0 && !settled
  const none = hidden ? 'no threads match' : board.threads > 0 ? 'no threads to show' : 'no threads yet'
  return (
    <div className={STUCK}>
      <div id="home-boards-peek" className="flex h-[70px] items-center gap-2.5 max-[359px]:gap-2 rounded-card border border-primaryStroke bg-backgroundSecondary p-2">
        {failed ? (
          <>
            <span aria-live="polite" className="line-clamp-3 min-w-0 flex-1 pl-1 text-[13px] font-semibold leading-4 text-textPrimary">
              threads did not load
            </span>
            <Button id="home-boards-retry" size="sm" onClick={retry} className="h-11 shrink-0 px-3 text-[13px] max-[359px]:px-2">
              try again
            </Button>
          </>
        ) : (
          <>
            <PeekPicture latest={latest} near={near} round={round} />
            <PeekWords board={board} latest={latest} waiting={waiting} none={none} />
          </>
        )}
        <Link id="home-boards-open" to={`/board/${board.slug}`} onClick={() => keepBoard(board.slug)} className={buttonClassName('secondary', 'h-11 max-w-[45%] shrink-0 px-3 text-[13px] max-[359px]:px-2', 'sm')}>
          <span className="truncate">open /{board.slug}/</span>
        </Link>
      </div>
    </div>
  )
}

function Totals({ data, near }: { data: GetBoardsResponse; near: boolean }) {
  return (
    <div className="relative mt-3.5 flex items-center gap-3.5 border-t border-secondaryStroke pt-3">
      <span className="block h-[104px] w-[104px] shrink-0">{near && <img src="/icon-512.png" alt="" width={104} height={104} loading="lazy" decoding="async" className="h-full w-full" />}</span>
      <dl aria-label="site stats" className="min-w-0 flex-1">
        {totalRows(data).map((row, at) => (
          <div key={row.label} className={cn('flex h-[30px] items-center justify-between', at > 0 && 'border-t border-primaryStroke')}>
            <dt className="text-[13px] text-textSecondary">{row.label}</dt>
            <dd className={cn('font-code text-sm tabular-nums text-textPrimary', at === 0 && 'font-bold')}>{row.value?.toLocaleString('en-US')}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function biggest(boards: readonly Board[]): string {
  return boards.reduce<Board | undefined>((most, board) => (most && most.threads >= board.threads ? most : board), undefined)?.slug ?? ''
}

function Loaded({ data, near }: { data: GetBoardsResponse; near: boolean }) {
  const { boards } = data
  const { lists, settled, retry } = useEveryBoardThreads(boards)
  const { filters, ready } = useFilters()
  const [round, tryPictures] = usePictureRound()
  const latest = useMemo(() => new Map(lists.map(({ board, cards }) => [board.slug, ready ? latestOf(allowedCards(cards, filters)) : null])), [lists, filters, ready])
  const [held, setHeld] = useState(() => tiles(data))
  const kept = keptTiles(held, tiles(data))
  if (kept !== held) setHeld(kept)
  const groups = useMemo(() => grouped(kept), [kept])
  const bySlug = useMemo(() => new Map(boards.map((board) => [board.slug, board])), [boards])
  const [asked, setAsked] = useState(() => keptBoard() || biggest(boards))
  const pick = (slug: string) => {
    keepBoard(slug)
    setAsked(slug)
    tryPictures()
  }
  const picked = boards.find((board) => board.slug === asked) ?? boards.find((board) => board.slug === biggest(boards))
  const newest = picked ? (latest.get(picked.slug) ?? null) : null
  const failed = !!picked?.threads && lists.some((list) => list.board.slug === picked.slug && list.failed && list.cards.length === 0)
  const hidden = !newest && lists.some(({ board, cards }) => board.slug === picked?.slug && cards.length > 0)
  return (
    <>
      <h2 className="flex h-[35px] items-end gap-2 px-0.5 pb-2 font-code text-[11px] leading-[15px] text-textTertiary">
        <b className="font-medium text-textSecondary">boards</b>
        <span className="truncate">
          {counted(boards.length, 'board', 'boards')} · {counted(data.totals.threads, 'thread', 'threads')}
        </span>
      </h2>
      {picked ? (
        <>
          <BoardMap groups={groups} boards={bySlug} latest={latest} near={near} picked={picked.slug} onPick={pick} round={round} />
          <Peek board={picked} latest={newest} near={near} settled={settled && ready} hidden={hidden} failed={failed} retry={retry} round={round} />
        </>
      ) : (
        <p id="home-boards-none" className="flex h-[70px] items-center justify-center text-sm text-textSecondary">
          no boards yet
        </p>
      )}
      <Totals data={data} near={near} />
    </>
  )
}

function Body({ near }: { near: boolean }) {
  const { data, failure, retry } = useBoards()
  if (data) return <Loaded data={data} near={near} />
  if (failure) return <Failed id="home-boards-failed" words="boards did not load" retry={() => void retry()} />
  return (
    <Skeleton id="home-boards-loading" className="pt-[35px]">
      <div style={{ height: PHONE_HEIGHT }}>
        <Bone className="h-full w-full rounded-card" />
      </div>
      <Bone className="mt-1 h-[70px] w-full rounded-card" />
      <Bone className="mt-[27px] h-[150px] w-full rounded-card" />
    </Skeleton>
  )
}

export function PhoneBoards() {
  const box = useRef<HTMLDivElement>(null)
  const near = useShownOnce(box)
  return (
    <div ref={box}>
      <Body near={near} />
    </div>
  )
}
