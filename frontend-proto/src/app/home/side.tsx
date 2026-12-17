import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardStore, useBoardVersion } from '@/app/board/store'
import { BOARDS, type Board } from '@/contracts/model'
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

function accent(board: Board): string {
  return `rgb(${board.accent.join(' ')})`
}

export function BoardCats() {
  useBoardVersion()
  const byslug = new Map(BOARDS.map((board) => [board.slug, board]))
  const counts = new Map(BOARDS.map((board) => [board.slug, boardStore.threadsFor(board.slug).active.length]))
  return (
    <dl className="divide-y divide-primaryStroke">
      {GROUPS.map((group) => (
        <div key={group.name} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-2 px-1 py-1 max-sm:grid-cols-1 max-sm:py-2">
          <dt className="flex min-h-9 items-center font-code text-xs text-textTertiary max-sm:min-h-6">{group.name}</dt>
          <dd className="flex min-w-0 flex-wrap gap-x-1">
            {group.slugs.map((slug) => {
              const board = byslug.get(slug)
              if (!board) return null
              return (
                <Tooltip key={slug} content={`${counts.get(slug) ?? 0} threads`}>
                  <Link to={`/board/${slug}`} className={LINK} style={{ color: accent(board) }}>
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

export function HomeStats() {
  useBoardVersion()
  const heroRef = useRef<HTMLElement>(null)
  const [tight, setTight] = useState(false)
  let threads = 0
  let posts = 0
  let images = 0
  let archived = 0
  for (const board of BOARDS) {
    const list = boardStore.threadsFor(board.slug)
    threads += list.active.length
    archived += list.archived.length
    for (const card of list.active) {
      posts += card.replies + 1
      images += card.images
    }
  }
  const stats = [
    { label: 'boards', value: BOARDS.length },
    { label: 'threads', value: threads },
    { label: 'posts', value: posts },
    { label: 'images', value: images },
    { label: 'archive', value: archived }
  ]
  const hero = stats.find((stat) => stat.label === 'posts') ?? stats[0]
  const rest = stats.filter((stat) => stat !== hero)
  const seen = useRef(hero.value)
  if (seen.current !== hero.value) {
    seen.current = hero.value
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
    <dl className="grid grid-cols-3 grid-rows-2 gap-2">
      <div className="col-span-1 row-span-2 flex min-w-0 flex-col justify-between rounded-card border border-secondaryStroke bg-backgroundTertiary px-3 py-2.5">
        <dt className="truncate font-code text-xs text-textSecondary">{hero.label}</dt>
        <dd ref={heroRef} className={`min-w-0 max-w-full overflow-hidden font-code leading-none tabular-nums text-textPrimary ${tight ? 'text-4xl' : 'text-5xl'}`}>
          {hero.value.toLocaleString('en-US')}
        </dd>
      </div>
      {rest.map((stat) => (
        <div key={stat.label} className="flex min-w-0 flex-col gap-1 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-2">
          <dt className="truncate font-code text-xs text-textTertiary">{stat.label}</dt>
          <dd className="min-w-0 truncate font-code text-xl leading-none tabular-nums text-textPrimary">{stat.value.toLocaleString('en-US')}</dd>
        </div>
      ))}
    </dl>
  )
}
