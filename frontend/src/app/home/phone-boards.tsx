import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { useEarlyFilters } from '@/app/board/prefs'
import { boardHue } from '@/app/home/board-hue'
import { allowedCards, type Latest, latestOf } from '@/app/home/board-latest'
import { BoardPicture, usePictureRound } from '@/app/home/board-picture'
import { useHomeBoards, useHomeLists } from '@/app/home/home-lists'
import { useShownOnce } from '@/app/home/page-shown'
import { keepRest, type Rest, restOf, type Room, useRoom } from '@/app/home/boards-room'
import { FeedBones, FeedOutline, PhoneFeed } from '@/app/home/phone-boards-feed'
import { place, tiles } from '@/app/home/side'
import { bigTiles, fit, fitUnder, grouped, keptTiles, PHONE, PHONE_GAP, PHONE_TILE_GAP, type Placed, type Rect, slugSize, type Tile } from '@/app/home/treemap'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { Board } from '@/contracts/model'
import { Button } from '@/shared-components/Button'
import { signPieces } from '@/shared-components/direction-marks'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const TILE =
  'group absolute block overflow-hidden rounded-card border border-transparent bg-[color:var(--board-fill)] text-left font-code outline-none hover:border-[color:var(--board-ink)] focus-visible:border-[color:var(--board-ink)] active:border-[color:var(--board-ink)]'
const VEIL = 'absolute inset-0 bg-[linear-gradient(to_bottom,var(--board-veil)_38px,transparent_76px)]'
const SUBJECT_ROOM = 66
const STANDS = 'shrink-0 touch-pan-x touch-pinch-zoom'

function shrunk<T>(box: Rect<T>, by: number): CSSProperties {
  return place({ ...box, w: box.w - by, h: box.h - by })
}

function BoardTile({ box, big, board, latest, near, round }: { box: Rect<Tile>; big: boolean; board: Tile; latest: Latest | null; near: boolean; round: number }) {
  const size = slugSize(box.w - PHONE_TILE_GAP, board.slug)
  const live = board.threads > 0
  const pictured = big && live
  return (
    <Tooltip content={`open /${board.slug}/`}>
      <Link
        to={`/board/${board.slug}`}
        data-board={board.slug}
        aria-label={`open /${board.slug}/${live ? `, ${counted(board.threads, 'thread', 'threads')}` : ''}`}
        className={cn(TILE, live ? 'text-[color:var(--board-ink)]' : 'text-[color:var(--board-quiet)]')}
        style={{ ...shrunk(box, PHONE_TILE_GAP), ...boardHue(board.hue) }}
      >
        {pictured && (
          <span aria-hidden className="absolute inset-x-0 bottom-[44px] top-0 overflow-hidden bg-[color:var(--board-picture)]">
            {near && !!latest?.images.length && (
              <>
                <BoardPicture srcs={latest.images} round={round} side={320} near={near} mark={null} still />
                <span className={VEIL} />
              </>
            )}
          </span>
        )}
        {pictured && latest && <Ago brief at={latest.at} className="absolute left-[7px] top-[6px] text-[10px] leading-[12px] text-textPrimary/85" />}
        {live && (
          <span aria-hidden className={cn('absolute right-[7px] top-[4px] text-right font-semibold text-textPrimary', pictured ? 'text-[20px] leading-[22px]' : 'text-[16px] leading-[22px]')}>
            {compactCount(board.threads)}
            {pictured && <span className="block text-[9.5px] font-normal leading-[10px] opacity-80">{board.threads === 1 ? 'thread' : 'threads'}</span>}
          </span>
        )}
        <span aria-hidden className={cn('absolute bottom-[5px]', size === 10 ? 'left-[4px] right-px' : 'left-[7px] right-[6px]')}>
          {live && box.h - PHONE_TILE_GAP >= SUBJECT_ROOM && (
            <span className="block truncate font-sans text-[11px] leading-[14px] text-textPrimary/90">{latest ? signPieces(latest.words) : '\u00a0'}</span>
          )}
          <span className="block truncate leading-[17px]" style={{ fontSize: size }}>
            /{board.slug}/
          </span>
        </span>
      </Link>
    </Tooltip>
  )
}

type MapProps = {
  placed: Placed[]
  rest: Rest
  boards: Map<string, Board>
  latest: Map<string, Latest | null>
  near: boolean
  round: number
}

function BoardMap({ placed, rest, boards, latest, near, round }: MapProps) {
  const big = useMemo(() => bigTiles(placed), [placed])
  return (
    <div id="home-boards-map" className={cn('relative w-full overflow-hidden', rest.stands && STANDS)} style={{ height: rest.height }}>
      {placed.map((group) => (
        <section
          key={group.name}
          aria-label={group.name}
          className="absolute flex flex-col rounded-card border border-primaryStroke bg-backgroundSecondary px-[2px] pb-[2px]"
          style={shrunk({ ...group, item: group.name }, PHONE_GAP)}
        >
          <span aria-hidden className="h-[18px] shrink-0 truncate pl-[5px] pr-[2px] font-code text-[10px] leading-[18px] text-textTertiary">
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
                round={round}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function MapSlot({ id, rest, children }: { id: string; rest: Rest; children: ReactNode }) {
  return (
    <div
      id={id}
      aria-live="polite"
      className={cn('flex flex-col items-center justify-center gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary text-center text-sm text-textSecondary', rest.stands && STANDS)}
      style={{ height: rest.height }}
    >
      {children}
    </div>
  )
}

type Laid = { rest: Rest; placed: Placed[] }

function laidIn(boards: Tile[], { width, room }: Room): Laid {
  const groups = grouped(boards)
  const under = fitUnder(groups, width + PHONE_GAP, room + PHONE_GAP)
  const laid = under ?? fit(groups, width + PHONE_GAP, PHONE)
  return { rest: { height: laid.h - PHONE_GAP, stands: !!under }, placed: laid.groups }
}

type PageProps = { size: Room; near: boolean; restore: boolean }

function Loaded({ data, size, near, restore }: PageProps & { data: GetBoardsResponse }) {
  const { boards } = data
  const { lists } = useHomeLists()
  const { filters, ready } = useEarlyFilters()
  const round = usePictureRound()
  const latest = useMemo(() => new Map(lists.map(({ board, cards }) => [board.slug, ready ? latestOf(allowedCards(cards, filters)) : null])), [lists, filters, ready])
  const [held, setHeld] = useState(() => tiles(data))
  const kept = keptTiles(held, tiles(data))
  if (kept !== held) setHeld(kept)
  const { rest, placed } = useMemo(() => laidIn(kept, size), [kept, size])
  const bySlug = useMemo(() => new Map(boards.map((board) => [board.slug, board])), [boards])
  const hues = useMemo(() => new Map(boards.map((board) => [board.slug, board.hue])), [boards])
  const some = boards.length > 0
  useEffect(() => {
    if (some) keepRest(size, rest)
  }, [some, size, rest])
  if (!some) {
    const bare = restOf(size)
    return (
      <Column stands={bare.stands}>
        <MapSlot id="home-boards-none" rest={bare}>
          <img src="/icon-512.png" alt="" width={64} height={64} className="h-[64px] w-[64px] [image-rendering:pixelated]" />
          <p>no boards yet</p>
        </MapSlot>
        <FeedOutline stands={bare.stands} />
      </Column>
    )
  }
  return (
    <Column stands={rest.stands}>
      <BoardMap placed={placed} rest={rest} boards={bySlug} latest={latest} near={near} round={round} />
      <PhoneFeed hues={hues} near={near} stands={rest.stands} restore={restore} />
    </Column>
  )
}

function Column({ stands, children }: { stands: boolean; children: ReactNode }) {
  return <div className={cn('flex flex-col pt-[10px]', stands ? 'absolute inset-0 px-2.5' : 'flex-1')}>{children}</div>
}

function Body(props: PageProps) {
  const { data, failure, retry } = useHomeBoards()
  const rest = useMemo(() => restOf(props.size), [props.size])
  if (data) return <Loaded data={data} {...props} />
  if (failure) {
    return (
      <Column stands={rest.stands}>
        <MapSlot id="home-boards-failed" rest={rest}>
          <p>boards did not load</p>
          <Button size="sm" variant="primary" onClick={() => void retry()}>
            try again
          </Button>
        </MapSlot>
        <FeedOutline stands={rest.stands} />
      </Column>
    )
  }
  return (
    <Column stands={rest.stands}>
      <Skeleton id="home-boards-loading" className={cn(rest.stands && STANDS)} style={{ height: rest.height }}>
        <Bone className="h-full w-full rounded-card" />
      </Skeleton>
      <FeedBones stands={rest.stands} />
    </Column>
  )
}

export function PhoneBoards({ restore }: { restore: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const near = useShownOnce(box)
  const size = useRoom(ruler)
  return (
    <div ref={box} className="flex flex-1 flex-col">
      <div ref={ruler} aria-hidden className="h-0">
        <span className="pointer-events-none invisible fixed left-0 top-0 h-[calc(100svh-var(--banner-h,0px))] w-0" />
      </div>
      {size && <Body size={size} near={near} restore={restore} />}
    </div>
  )
}
