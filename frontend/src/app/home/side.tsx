import { useQuery } from '@tanstack/react-query'
import { type CSSProperties, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardsQuery, useBoards } from '@/app/board/data'
import { type Box, fit, grouped, label, type Listed, type Tile, W } from '@/app/home/treemap'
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

function BoardMap({ groups }: { groups: Listed[] }) {
  const map = useRef<HTMLDivElement>(null)
  const width = useWidth(map) || W
  const laid = useMemo(() => fit(groups, width), [groups, width])
  return (
    <div ref={map} className="relative w-full overflow-hidden" style={{ height: laid.h }}>
      {laid.groups.map((group) => (
        <div key={group.name} className="absolute flex flex-col rounded-card border-2 border-background bg-backgroundSecondary" style={place(group)}>
          <span className="h-3.5 shrink-0 truncate px-1 font-code text-[9.5px] leading-[14px] text-textTertiary">{group.name}</span>
          <div className="relative min-h-0 flex-1">
            {group.boards.map(({ item: board, ...box }) => {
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

export function BoardCats() {
  const boards = useQuery({ ...boardsQuery, select: tiles }).data
  const groups = useMemo(() => grouped(boards ?? []), [boards])
  return <BoardMap groups={groups} />
}

export function totalRows(data: GetBoardsResponse | undefined): { label: string; value: number | undefined }[] {
  return [
    { label: 'posts', value: data?.totals.posts },
    { label: 'boards', value: data?.boards.length },
    { label: 'threads', value: data?.totals.threads },
    { label: 'images', value: data?.totals.images },
    { label: 'archived', value: data?.totals.archived }
  ]
}

export function BoardLedger() {
  const listed = useBoards()
  const data = listed.data
  const failed = !data && !!listed.failure
  const rows = totalRows(data)
  return (
    <div id="home-stats" className="relative mt-2.5 flex h-[122px] justify-end border-t border-primaryStroke pt-1.5">
      <table aria-label="site stats" className="h-[110px] w-[210px] max-w-full border-collapse">
        <tbody>
          {rows.map((row, at) => (
            <tr key={row.label} className="h-[22px] border-b border-backgroundSecondary last:border-b-0 hover:[&>th]:text-textPrimary">
              <th scope="row" className="text-left text-xs font-normal text-textSecondary">
                {row.label}
              </th>
              <td className={`whitespace-nowrap text-right font-code text-[13px] tabular-nums text-textPrimary ${at ? '' : 'font-bold'}`}>
                {row.value === undefined ? ' ' : row.value.toLocaleString('en-US')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {failed && (
        <p id="stats-failed" className="absolute inset-0 flex items-center justify-center bg-background text-center text-sm text-textSecondary">
          stats did not load
        </p>
      )}
    </div>
  )
}
