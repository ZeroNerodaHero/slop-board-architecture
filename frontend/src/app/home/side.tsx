import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardColor, useBoards } from '@/app/board/data'
import type { Board } from '@/contracts/model'
import { Tooltip } from '@/shared-components/Tooltip'
import { counted } from '@/utils/count'

const GROUPS: { name: string; slugs: string[] }[] = [
  { name: 'japanese culture', slugs: ['anime'] },
  { name: 'video games', slugs: ['games'] },
  { name: 'interests', slugs: ['tech', 'auto', 'music'] },
  { name: 'other', slugs: ['soc'] },
  { name: 'misc', slugs: ['meta', 'random'] }
]

const LINK =
  'flex min-h-11 items-center rounded-control border border-transparent px-2 font-code text-sm outline-none hover:border-primaryStroke hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue sm:min-h-9'

type Listed = { name: string; boards: Board[] }

type Rect<T> = { item: T; x: number; y: number; w: number; h: number }

const W = 400
const H = 240
const LABEL = 14
const EDGE = 4
const COUNT_CH = 0.6

function weight(threads: number): number {
  return Math.max(threads, 20)
}

function squarify<T>(items: T[], value: (item: T) => number, x: number, y: number, w: number, h: number): Rect<T>[] {
  const total = items.reduce((sum, item) => sum + value(item), 0)
  if (!total || w <= 0 || h <= 0) return []
  const scale = (w * h) / total
  const nodes = items.map((item) => ({ item, area: value(item) * scale })).sort((p, q) => q.area - p.area)
  const out: Rect<T>[] = []
  let rx = x
  let ry = y
  let rw = w
  let rh = h
  let row: typeof nodes = []
  const sum = (r: typeof nodes) => r.reduce((acc, n) => acc + n.area, 0)
  const worst = (r: typeof nodes, side: number) => {
    const area = sum(r)
    const most = Math.max(...r.map((n) => n.area))
    const least = Math.min(...r.map((n) => n.area))
    return Math.max((side * side * most) / (area * area), (area * area) / (side * side * least))
  }
  const lay = (r: typeof nodes) => {
    const area = sum(r)
    if (rw >= rh) {
      const cw = area / rh
      let cy = ry
      for (const n of r) {
        const ch = n.area / cw
        out.push({ item: n.item, x: rx, y: cy, w: cw, h: ch })
        cy += ch
      }
      rx += cw
      rw -= cw
    } else {
      const ch = area / rw
      let cx = rx
      for (const n of r) {
        const cw = n.area / ch
        out.push({ item: n.item, x: cx, y: ry, w: cw, h: ch })
        cx += cw
      }
      ry += ch
      rh -= ch
    }
  }
  for (const n of nodes) {
    const side = Math.min(rw, rh)
    if (row.length && worst(row, side) < worst([...row, n], side)) {
      lay(row)
      row = []
    }
    row.push(n)
  }
  if (row.length) lay(row)
  return out
}

function place(rect: { x: number; y: number; w: number; h: number }, w: number, h: number): CSSProperties {
  return { left: `${(rect.x / w) * 100}%`, top: `${(rect.y / h) * 100}%`, width: `${(rect.w / w) * 100}%`, height: `${(rect.h / h) * 100}%` }
}

const BLOCK =
  'absolute flex flex-col justify-end overflow-hidden rounded-card border border-backgroundSecondary bg-[hsl(var(--h)_38%_20%)] font-code text-[hsl(var(--h)_55%_62%)] outline-none hover:border-[hsl(var(--h)_55%_62%)] hover:bg-[hsl(var(--h)_44%_27%)] focus-visible:border-[hsl(var(--h)_55%_62%)] focus-visible:bg-[hsl(var(--h)_44%_27%)]'

function useWidth(ref: RefObject<HTMLElement | null>): number {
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

function BoardMap({ groups }: { groups: Listed[] }) {
  const [cat, setCat] = useState<string | null>(null)
  const map = useRef<HTMLDivElement>(null)
  const scale = (useWidth(map) || W) / W
  const sized = groups.map((group) => ({ ...group, v: group.boards.reduce((sum, board) => sum + weight(board.threads), 0) }))
  return (
    <div className="hidden sm:[@container(min-width:340px)]:block">
      <div ref={map} className="relative aspect-[5/3] w-full overflow-hidden" onPointerLeave={() => setCat(null)}>
        {squarify(sized, (group) => group.v, 0, 0, W, H).map((rect) => {
          const iw = rect.w - EDGE
          const ih = rect.h - EDGE - LABEL
          return (
            <div
              key={rect.item.name}
              className={`absolute flex flex-col rounded-card border-2 border-background bg-backgroundSecondary ${cat && cat !== rect.item.name ? 'opacity-30' : ''}`}
              style={place(rect, W, H)}
              onPointerEnter={() => setCat(rect.item.name)}
              onFocus={() => setCat(rect.item.name)}
              onBlur={() => setCat(null)}
            >
              <span className="h-3.5 shrink-0 truncate px-1 font-code text-[9.5px] leading-[14px] text-textTertiary">{rect.item.name}</span>
              <div className="relative min-h-0 flex-1">
                {squarify(rect.item.boards, (board) => weight(board.threads), 0, 0, iw, ih).map(({ item: board, ...box }) => {
                  const w = box.w * scale
                  const h = box.h * scale
                  const tiny = w < 58 || h < 36
                  const small = !tiny && (w < 78 || h < 44)
                  const threads = counted(board.threads, 'thread', 'threads')
                  const roomy = !tiny && w >= threads.length * COUNT_CH * (small ? 10 : 10.5) + 12
                  return (
                    <Tooltip key={board.slug} content={roomy ? null : threads}>
                      <Link
                        to={`/board/${board.slug}`}
                        aria-label={`/${board.slug}/ ${threads}`}
                        className={`${BLOCK} ${tiny ? 'px-[3px] py-0.5' : 'px-[5px] py-1'}`}
                        style={{ ...place(box, iw, ih), '--h': board.hue } as CSSProperties}
                      >
                        <span className={`truncate ${tiny ? 'text-[10px] leading-3' : small ? 'text-[11px] leading-[13px]' : 'text-[13px] leading-4'}`}>/{board.slug}/</span>
                        {roomy && <span className={`truncate leading-[13px] text-textSecondary ${small ? 'text-[10px]' : 'text-[10.5px]'}`}>{threads}</span>}
                      </Link>
                    </Tooltip>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex h-8 items-center gap-[3px] overflow-hidden">
        {groups.map((group) => (
          <span
            key={group.name}
            onPointerEnter={() => setCat(group.name)}
            onPointerLeave={() => setCat(null)}
            className={`flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-control border px-[5px] font-code text-[10px] ${cat === group.name ? 'border-secondaryStroke bg-backgroundTertiary text-textPrimary' : 'border-primaryStroke bg-backgroundSecondary text-textSecondary'}`}
          >
            {group.name}
          </span>
        ))}
      </div>
    </div>
  )
}

function BoardList({ groups }: { groups: Listed[] }) {
  return (
    <dl className="divide-y divide-primaryStroke sm:[@container(min-width:340px)]:hidden">
      {groups.map((group) => (
        <div key={group.name} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-2 px-1 py-1 max-sm:grid-cols-1 max-sm:py-2">
          <dt className="flex min-h-9 items-center font-code text-xs text-textTertiary max-sm:min-h-6">{group.name}</dt>
          <dd className="flex min-h-11 min-w-0 flex-wrap gap-x-1 sm:min-h-9">
            {group.boards.map((board) => (
              <Tooltip key={board.slug} content={counted(board.threads, 'thread', 'threads')}>
                <Link to={`/board/${board.slug}`} className={LINK} style={{ color: boardColor(board.hue) }}>
                  /{board.title}/
                </Link>
              </Tooltip>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function BoardCats() {
  const boards = useBoards().data?.boards ?? []
  const byslug = new Map(boards.map((board) => [board.slug, board]))
  const grouped = new Set(GROUPS.flatMap((group) => group.slugs))
  const rest = boards.filter((board) => !grouped.has(board.slug)).map((board) => board.slug)
  const groups = GROUPS.map((group, i) => ({
    name: group.name,
    boards: (i === GROUPS.length - 1 ? [...group.slugs, ...rest] : group.slugs).flatMap((slug) => byslug.get(slug) ?? [])
  }))
  const shown = groups.filter((group) => group.boards.length)
  return (
    <div className="[container-type:inline-size]">
      <BoardMap groups={shown} />
      <BoardList groups={groups} />
    </div>
  )
}

function count(value: number | undefined): string {
  return value === undefined ? ' ' : value.toLocaleString('en-US')
}

export function HomeStats() {
  const listed = useBoards()
  const data = listed.data
  const failed = !data && !!listed.failure
  const heroRef = useRef<HTMLElement>(null)
  const [tight, setTight] = useState(false)
  const hero = { label: 'posts', value: data?.totals.posts }
  const rest = [
    { label: 'boards', value: data?.boards.length },
    { label: 'threads', value: data?.totals.threads },
    { label: 'images', value: data?.totals.images },
    { label: 'archived', value: data?.totals.archived }
  ]
  const [seen, setSeen] = useState(hero.value)
  if (seen !== hero.value) {
    setSeen(hero.value)
    if (tight) setTight(false)
  }
  useLayoutEffect(() => {
    const el = heroRef.current
    if (!el || tight) return
    const measure = () => {
      if (el.scrollWidth > el.clientWidth + 1) setTight(true)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [hero.value, tight])
  return (
    <div className="relative">
      <dl className="grid grid-cols-3 grid-rows-2 gap-2">
        <div className="col-span-1 row-span-2 flex min-w-0 flex-col justify-between rounded-card border border-secondaryStroke bg-backgroundTertiary px-3 py-2.5">
          <dt className="truncate font-code text-xs text-textSecondary">{hero.label}</dt>
          <dd ref={heroRef} className={`min-w-0 max-w-full overflow-hidden font-code leading-none tabular-nums text-textPrimary ${tight ? 'text-4xl' : 'text-5xl'}`}>
            {count(hero.value)}
          </dd>
        </div>
        {rest.map((stat) => (
          <div key={stat.label} className="flex min-w-0 flex-col gap-1 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-2">
            <dt className="truncate font-code text-xs text-textTertiary">{stat.label}</dt>
            <dd className="min-w-0 truncate font-code text-xl leading-none tabular-nums text-textPrimary">{count(stat.value)}</dd>
          </div>
        ))}
      </dl>
      {failed && (
        <p id="stats-failed" className="absolute inset-0 flex items-center justify-center rounded-card bg-backgroundSecondary text-center text-textSecondary">
          stats did not load
        </p>
      )}
    </div>
  )
}
