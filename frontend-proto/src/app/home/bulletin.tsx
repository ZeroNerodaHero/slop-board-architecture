import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { fetchRanked, type RankedThread } from '@/app/home/rank-client'
import { BOARDS } from '@/contracts/model'
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { cn } from '@/utils/cn'

const LINK =
  'rounded-card border border-transparent outline-none hover:border-primaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function tone(board: string): string | undefined {
  const found = BOARDS.find((item) => item.slug === board)
  return found ? `rgb(${found.accent.join(' ')})` : undefined
}

function Feature({ thread }: { thread: RankedThread }) {
  return (
    <Link to={`/board/${thread.board}/${thread.slug}`} className={cn(LINK, 'flex min-w-0 flex-col')}>
      <span className="block aspect-[2/1] max-h-56 w-full overflow-hidden rounded-card bg-backgroundTertiary">
        {thread.image && (
          <img src={thread.image.src} alt="" width={thread.image.w} height={thread.image.h} className="h-full w-full object-cover" />
        )}
      </span>
      <span className="mt-2 font-code text-xs" style={{ color: tone(thread.board) }}>
        /{thread.board}/
      </span>
      <span className="mt-1 line-clamp-2 text-xl font-semibold leading-tight text-textPrimary">{thread.subject}</span>
      {thread.excerpt ? <span className="mt-1 line-clamp-3 text-sm text-textSecondary">{thread.excerpt}</span> : null}
    </Link>
  )
}

function Headline({ thread }: { thread: RankedThread }) {
  return (
    <Link to={`/board/${thread.board}/${thread.slug}`} className={cn(LINK, 'flex min-w-0 flex-col')}>
      <span className="block aspect-[16/10] w-full overflow-hidden rounded-card bg-backgroundTertiary">
        {thread.image && (
          <img src={thread.image.src} alt="" width={thread.image.w} height={thread.image.h} className="h-full w-full object-cover" />
        )}
      </span>
      <span className="mt-1 font-code text-[11px]" style={{ color: tone(thread.board) }}>
        /{thread.board}/
      </span>
      <span className="line-clamp-2 text-sm font-semibold leading-snug text-textPrimary">{thread.subject}</span>
    </Link>
  )
}

export function Bulletin() {
  const [rows, setRows] = useState<RankedThread[] | null>(null)
  useEffect(() => {
    let live = true
    void fetchRanked(5).then((next) => {
      if (live) setRows(next)
    })
    return () => {
      live = false
    }
  }, [])
  const feature = rows?.[0]
  const rest = rows?.slice(1, 5) ?? []
  return (
    <section aria-labelledby="home-bulletin-title" className="flex min-h-0 min-w-0 shrink-0 flex-col">
      <h2 className="sticky top-[var(--banner-h,0px)] z-30 flex h-16 w-fit items-center max-md:static">
        <span id="home-bulletin-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm')}>
          bulletin
        </span>
      </h2>
      {feature ? (
        <Feature thread={feature} />
      ) : (
        <span className="block aspect-[2/1] max-h-56 w-full rounded-card bg-backgroundTertiary" />
      )}
      <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {(rest.length > 0 ? rest : [0, 1, 2, 3]).map((item, i) => (
          <li key={typeof item === 'number' ? i : item.slug} className="min-w-0">
            {typeof item === 'number' ? <span className="block aspect-[16/10] rounded-card bg-backgroundTertiary" /> : <Headline thread={item} />}
          </li>
        ))}
      </ul>
    </section>
  )
}
