import { type CSSProperties, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { useBoards, useEveryBoardThreads } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useFilters } from '@/app/board/prefs'
import { allowedCards, type Latest, latestOf } from '@/app/home/board-latest'
import { keepBoard, keptBoard } from '@/app/home/kept-board'
import { Failed } from '@/app/home/phone-lists'
import { place, tiles, totalRows, useWidth } from '@/app/home/side'
import { bigTiles, fit, grouped, type Listed, PHONE, PHONE_GAP, PHONE_HEIGHT, PHONE_TILE_GAP, type Rect, slugSize, type Tile, W } from '@/app/home/treemap'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { Board } from '@/contracts/model'
import { useReducedMotion } from '@/infra/mobile'
import { buttonClassName } from '@/shared-components/Button'
import { GeneratedAvatar } from '@/shared-components/GeneratedAvatar'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const MONO = 'font-code text-[10.5px] leading-[14px] text-textTertiary'
const TILE =
  'group absolute block overflow-hidden rounded-card border bg-[hsl(var(--h)_33%_18%)] text-left font-code text-[hsl(var(--h)_66%_65%)] outline-none hover:border-[hsl(var(--h)_66%_65%)] focus-visible:border-[hsl(var(--h)_66%_65%)]'
const FAINT =
  'absolute inset-0 opacity-30 [-webkit-mask-image:linear-gradient(to_bottom,#000_25%,transparent_88%)] [mask-image:linear-gradient(to_bottom,#000_25%,transparent_88%)] group-hover:opacity-[0.44]'

function shrunk<T>(box: Rect<T>, by: number): CSSProperties {
  return place({ ...box, w: box.w - by, h: box.h - by })
}

function BoardTile({ box, big, latest, picked, onPick }: { box: Rect<Tile>; big: boolean; latest: Latest | null; picked: boolean; onPick: () => void }) {
  const board = box.item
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
      {latest?.image && (
        <span aria-hidden className={FAINT}>
          <LeadThumb src={latest.image} side={320} mark={null} still />
        </span>
      )}
      <span aria-hidden className={cn('absolute right-2 top-1.5 text-right font-bold', big ? 'text-[30px] leading-none' : 'text-xl leading-none')}>
        {compactCount(board.threads)}
        {big && <span className="mt-1 block text-[9.5px] font-normal leading-none text-[hsl(var(--h)_14%_70%)]">{board.threads === 1 ? 'thread' : 'threads'}</span>}
      </span>
      <span aria-hidden className="absolute bottom-[7px] left-2 right-1.5 leading-[1.1]" style={{ fontSize: slugSize(box.w - PHONE_TILE_GAP, board.slug) }}>
        {big && <span className="mb-1 block truncate font-sans text-[11px] leading-[1.2] text-white/80">{latest?.words ?? '\u00a0'}</span>}
        <span className="block truncate">/{board.slug}/</span>
      </span>
    </button>
  )
}

function BoardMap({ groups, latest, picked, onPick }: { groups: Listed[]; latest: Map<string, Latest | null>; picked: string; onPick: (slug: string) => void }) {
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
          className="absolute flex flex-col rounded-card border border-primaryStroke bg-backgroundSecondary px-0.5 pb-0.5"
          style={shrunk({ ...group, item: group.name }, PHONE_GAP)}
        >
          <span aria-hidden className="h-[18px] shrink-0 truncate px-1 font-code text-[10px] leading-[18px] text-textTertiary">
            {group.name}
          </span>
          <div className="relative min-h-0 flex-1">
            {group.boards.map((box) => (
              <BoardTile key={box.item.slug} box={box} big={big.has(box.item.slug)} latest={latest.get(box.item.slug) ?? null} picked={box.item.slug === picked} onPick={() => onPick(box.item.slug)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function Peek({ board, latest, settled, hidden }: { board: Board; latest: Latest | null; settled: boolean; hidden: boolean }) {
  const thread = latest?.thread
  const still = useReducedMotion()
  const waiting = !thread && board.threads > 0 && !settled
  const none = hidden ? 'no threads match' : board.threads > 0 ? 'threads did not load' : 'no threads yet'
  return (
    <div id="home-boards-peek" className="mt-1 flex h-[70px] items-center gap-2.5 max-[359px]:gap-2 rounded-card border border-primaryStroke bg-backgroundSecondary p-2">
      <span className="relative block h-[52px] w-[52px] max-[359px]:h-10 max-[359px]:w-10 shrink-0 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary">
        {thread && (thread.thumb || thread.video) && <LeadThumb key={thread.slug} src={thread.thumb} video={thread.video} side={160} mark="sm" still={still} />}
        {thread && !thread.thumb && !thread.video && <GeneratedAvatar name={`no.${thread.opNum}`} className="h-full w-full rounded-none border-0" />}
      </span>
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
      <Link id="home-boards-open" to={`/board/${board.slug}`} onClick={() => keepBoard(board.slug)} className={buttonClassName('secondary', 'h-11 max-w-[45%] shrink-0 px-3 text-[13px] max-[359px]:px-2', 'sm')}>
        <span className="truncate">open /{board.slug}/</span>
      </Link>
    </div>
  )
}

function Totals({ data }: { data: GetBoardsResponse }) {
  return (
    <div className="mt-3.5 flex items-center gap-3.5 border-t border-secondaryStroke pt-3">
      <img src="/icon-512.png" alt="" width={104} height={104} loading="lazy" decoding="async" className="h-[104px] w-[104px] shrink-0" />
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

function Loaded({ data }: { data: GetBoardsResponse }) {
  const { boards } = data
  const { lists, settled } = useEveryBoardThreads(boards)
  const { filters, ready } = useFilters()
  const latest = useMemo(() => new Map(lists.map(({ board, cards }) => [board.slug, ready ? latestOf(allowedCards(cards, filters)) : null])), [lists, filters, ready])
  const groups = useMemo(() => grouped(tiles(data)), [data])
  const [asked, setAsked] = useState(() => keptBoard() || biggest(boards))
  const pick = (slug: string) => {
    keepBoard(slug)
    setAsked(slug)
  }
  const picked = boards.find((board) => board.slug === asked) ?? boards.find((board) => board.slug === biggest(boards))
  const newest = picked ? (latest.get(picked.slug) ?? null) : null
  const hidden = !newest && lists.some(({ board, cards }) => board.slug === picked?.slug && cards.length > 0)
  return (
    <>
      <h2 className="flex h-[35px] items-end gap-2 px-0.5 pb-2 font-code text-[11px] leading-[15px] text-textTertiary">
        <b className="font-medium text-textSecondary">boards</b>
        <span className="truncate">
          {counted(boards.length, 'board', 'boards')} · {counted(data.totals.threads, 'thread', 'threads')}
        </span>
      </h2>
      <BoardMap groups={groups} latest={latest} picked={picked?.slug ?? ''} onPick={pick} />
      {picked && <Peek board={picked} latest={newest} settled={settled && ready} hidden={hidden} />}
      <Totals data={data} />
    </>
  )
}

export function PhoneBoards() {
  const { data, failure, retry } = useBoards()
  if (data) return <Loaded data={data} />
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
