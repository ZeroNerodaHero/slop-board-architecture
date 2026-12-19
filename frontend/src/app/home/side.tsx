import { type CSSProperties, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { useBoards } from '@/app/board/data'
import { type Box, fit, label, type Listed, W } from '@/app/home/treemap'
import { Tooltip } from '@/shared-components/Tooltip'
import { compactCount, counted } from '@/utils/count'

const GROUPS: { name: string; slugs: string[] }[] = [
  { name: 'japanese culture', slugs: ['anime'] },
  { name: 'video games', slugs: ['games'] },
  { name: 'interests', slugs: ['tech', 'auto', 'music'] },
  { name: 'other', slugs: ['soc'] },
  { name: 'misc', slugs: ['meta', 'random'] }
]

const BLOCK =
  'absolute block overflow-hidden rounded-card border border-backgroundSecondary bg-[hsl(var(--h)_38%_20%)] font-code text-[hsl(var(--h)_55%_62%)] outline-none hover:border-[hsl(var(--h)_55%_62%)] hover:bg-[hsl(var(--h)_44%_27%)] focus-visible:border-[hsl(var(--h)_55%_62%)] focus-visible:bg-[hsl(var(--h)_44%_27%)]'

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

function place(box: Box): CSSProperties {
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

export function BoardCats() {
  const boards = useBoards().data?.boards
  const groups = useMemo(() => {
    const listed = boards ?? []
    const byslug = new Map(listed.map((board) => [board.slug, board]))
    const grouped = new Set(GROUPS.flatMap((group) => group.slugs))
    const rest = listed.filter((board) => !grouped.has(board.slug)).map((board) => board.slug)
    return GROUPS.map((group, i) => ({
      name: group.name,
      boards: (i === GROUPS.length - 1 ? [...group.slugs, ...rest] : group.slugs).flatMap((slug) => byslug.get(slug) ?? [])
    })).filter((group) => group.boards.length)
  }, [boards])
  return <BoardMap groups={groups} />
}

function count(value: number | undefined): string {
  return value === undefined ? ' ' : value.toLocaleString('en-US')
}

const HERO = [
  { size: 'text-5xl', short: false },
  { size: 'text-4xl', short: false },
  { size: 'text-3xl', short: false },
  { size: 'text-2xl', short: false },
  { size: 'text-2xl', short: true },
  { size: 'text-xl', short: true }
]

export function HomeStats() {
  const listed = useBoards()
  const data = listed.data
  const failed = !data && !!listed.failure
  const heroRef = useRef<HTMLElement>(null)
  const fitted = useRef(0)
  const [step, setStep] = useState(0)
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
    if (step) setStep(0)
  }
  useLayoutEffect(() => {
    const el = heroRef.current
    if (!el) return
    const measure = () => {
      if (fitted.current && fitted.current !== el.clientWidth) {
        fitted.current = el.clientWidth
        setStep(0)
        return
      }
      fitted.current = el.clientWidth
      if (el.scrollWidth > el.clientWidth + 1) setStep((at) => Math.min(at + 1, HERO.length - 1))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [hero.value, step])
  const shown = HERO[step] ?? HERO[0]!
  return (
    <div className="relative">
      <dl className="grid grid-cols-3 grid-rows-2 gap-2">
        <div className="col-span-1 row-span-2 flex min-w-0 flex-col justify-between rounded-card border border-secondaryStroke bg-backgroundTertiary px-3 py-2.5">
          <dt className="truncate font-code text-xs text-textSecondary">{hero.label}</dt>
          <dd ref={heroRef} className={`min-w-0 max-w-full overflow-hidden font-code leading-none tabular-nums text-textPrimary ${shown.size}`}>
            {shown.short && hero.value !== undefined ? compactCount(hero.value) : count(hero.value)}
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
