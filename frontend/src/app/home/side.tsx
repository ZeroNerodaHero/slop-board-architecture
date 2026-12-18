import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardColor, useBoards } from '@/app/board/data'
import { Tooltip } from '@/shared-components/Tooltip'

const GROUPS: { name: string; slugs: string[] }[] = [
  { name: 'japanese culture', slugs: ['anime'] },
  { name: 'video games', slugs: ['games'] },
  { name: 'interests', slugs: ['tech', 'auto', 'music'] },
  { name: 'other', slugs: ['soc'] },
  { name: 'misc', slugs: ['meta', 'random'] }
]

const LINK =
  'flex min-h-11 items-center rounded-control border border-transparent px-2 font-code text-sm outline-none hover:border-primaryStroke hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue sm:min-h-9'

export function BoardCats() {
  const boards = useBoards().data?.boards ?? []
  const byslug = new Map(boards.map((board) => [board.slug, board]))
  const grouped = new Set(GROUPS.flatMap((group) => group.slugs))
  const rest = boards.filter((board) => !grouped.has(board.slug)).map((board) => board.slug)
  const groups = GROUPS.map((group, i) => (i === GROUPS.length - 1 ? { ...group, slugs: [...group.slugs, ...rest] } : group))
  return (
    <dl className="divide-y divide-primaryStroke">
      {groups.map((group) => (
        <div key={group.name} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-2 px-1 py-1 max-sm:grid-cols-1 max-sm:py-2">
          <dt className="flex min-h-9 items-center font-code text-xs text-textTertiary max-sm:min-h-6">{group.name}</dt>
          <dd className="flex min-h-11 min-w-0 flex-wrap gap-x-1 sm:min-h-9">
            {group.slugs.map((slug) => {
              const board = byslug.get(slug)
              if (!board) return null
              return (
                <Tooltip key={slug} content={`${board.threads} threads`}>
                  <Link to={`/board/${slug}`} className={LINK} style={{ color: boardColor(board.hue) }}>
                    /{board.title}/
                  </Link>
                </Tooltip>
              )
            })}
          </dd>
        </div>
      ))}
    </dl>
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
