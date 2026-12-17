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
  return (
    <dl className="divide-y divide-primaryStroke">
      {stats.map((stat) => (
        <div key={stat.label} className="flex min-h-9 items-center justify-between gap-3 px-1 py-1 font-code text-xs">
          <dt className="text-textTertiary">{stat.label}</dt>
          <dd className="tabular-nums text-textPrimary">{stat.value.toLocaleString('en-US')}</dd>
        </div>
      ))}
    </dl>
  )
}
