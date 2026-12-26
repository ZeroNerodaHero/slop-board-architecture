import { type CSSProperties, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { useHomeBoards } from '@/app/home/home-lists'
import { type Box, fit, grouped, keptTiles, label, type Listed, type Tile, W } from '@/app/home/treemap'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import { Tooltip } from '@/shared-components/Tooltip'
import { counted } from '@/utils/count'

const BLOCK =
  'absolute block overflow-hidden rounded-card border border-backgroundSecondary bg-[hsl(var(--h)_38%_20%)] font-code text-[hsl(var(--h)_55%_62%)] outline-none hover:border-[hsl(var(--h)_55%_62%)] hover:bg-[hsl(var(--h)_44%_27%)] focus-visible:border-[hsl(var(--h)_55%_62%)] focus-visible:bg-[hsl(var(--h)_44%_27%)]'

export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return width
}

export function place(box: Box): CSSProperties {
  return { left: box.x, top: box.y, width: box.w, height: box.h }
}

function BoardMap({ groups, boards }: { groups: Listed[]; boards: ReadonlyMap<string, Tile> }) {
  const map = useRef<HTMLDivElement>(null)
  const width = useWidth(map) || W
  const laid = useMemo(() => fit(groups, width), [groups, width])
  return (
    <div ref={map} className="relative w-full overflow-hidden" style={{ height: laid.h }}>
      {laid.groups.map((group) => (
        <div key={group.name} className="absolute flex flex-col rounded-card border-2 border-background bg-backgroundSecondary" style={place(group)}>
          <span className="h-3.5 shrink-0 truncate px-1 font-code text-[9.5px] leading-[14px] text-textTertiary">{group.name}</span>
          <div className="relative min-h-0 flex-1">
            {group.boards.map(({ item, ...box }) => {
              const board = boards.get(item.slug) ?? item
              const threads = counted(board.threads, 'thread', 'threads')
              const tag = label(box.w, box.h, board.slug, board.threads)
              return (
                <Tooltip key={board.slug} content={tag.unit ? null : threads}>
                  <Link
                    to={`/board/${board.slug}`}
                    aria-label={`/${board.slug}/ ${threads}`}
                    className={BLOCK}
                    style={{ ...place(box), '--h': board.hue } as CSSProperties}
                  >
                    {tag.number > 0 && (
                      <span
                        aria-hidden
                        className={`absolute right-3 flex text-right leading-none ${tag.short ? 'top-1/2 -translate-y-1/2 flex-row-reverse items-baseline gap-[5px]' : 'top-2.5 flex-col items-end gap-1'}`}
                      >
                        <span className={`font-sans font-extrabold tabular-nums tracking-[-0.03em] ${board.threads ? '' : 'opacity-[0.55]'}`} style={{ fontSize: tag.number }}>
                          {tag.count}
                        </span>
                        {tag.unit && <span className="font-code text-[10px] tracking-[0.02em] text-[hsl(var(--h)_14%_66%)]">{tag.unit}</span>}
                      </span>
                    )}
                    <span
                      aria-hidden
                      className={`absolute whitespace-nowrap font-code font-normal leading-none ${tag.short ? 'top-1/2 -translate-y-1/2' : 'bottom-[11px]'}`}
                      style={{ left: tag.pad, fontSize: tag.slug }}
                    >
                      /{board.slug}/
                    </span>
                  </Link>
                </Tooltip>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

export function tiles(data: GetBoardsResponse): Tile[] {
  return data.boards.map(({ slug, hue, threads, category }) => ({ slug, hue, threads, category }))
}

const NO_TILES: Tile[] = []

export function BoardCats() {
  const { data } = useHomeBoards()
  const [held, setHeld] = useState<Tile[]>(NO_TILES)
  const now = useMemo(() => (data ? tiles(data) : NO_TILES), [data])
  const kept = keptTiles(held, now)
  if (kept !== held) setHeld(kept)
  const groups = useMemo(() => grouped(kept), [kept])
  const boards = useMemo(() => new Map(now.map((tile) => [tile.slug, tile])), [now])
  return <BoardMap groups={groups} boards={boards} />
}
