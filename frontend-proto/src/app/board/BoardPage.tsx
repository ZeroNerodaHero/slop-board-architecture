import { Link, Navigate, useParams } from 'react-router-dom'

import { getThreads } from '@/contracts/get-threads'
import { BOARDS } from '@/contracts/model'
import { buttonClassName } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { ago } from '@/utils/since'

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const board = BOARDS.find((item) => item.slug === slug)
  if (!board) return <Navigate to="/" replace />
  const lists = getThreads(slug)
  return (
    <PageFrame wide shell title={`/${board.title}/`} titleId="board-title">
      <ul id="board-grid" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {lists.active.map((card) => (
          <li key={card.slug}>
            <Link to={`/board/${slug}/${card.slug}`} className="flex min-h-36 flex-col rounded-card border border-primaryStroke bg-backgroundSecondary p-3 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
              <span className="relative mb-2 h-24 overflow-hidden rounded-card border border-primaryStroke bg-background">
                {card.thumb && <img src={card.thumb} alt="" className="h-full w-full object-cover" />}
              </span>
              <span className="line-clamp-2 text-sm font-semibold">{card.subject}</span>
              <span className="mt-1 line-clamp-2 text-xs text-textTertiary">{card.excerpt}</span>
              <span className="mt-auto flex gap-3 pt-2 text-xs tabular-nums text-textSecondary">
                <span>{card.replies} replies</span>
                <span>{card.images} images</span>
                <span>{ago(new Date(card.bumpedAt).toISOString(), Date.now())}</span>
                {card.sunk && <span className="text-caution">sunk</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {lists.archived.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-textSecondary">archive</h2>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {lists.archived.map((card) => (
              <li key={card.slug}>
                <Link to={`/board/${slug}/${card.slug}`} className={buttonClassName('secondary', 'h-auto w-full flex-col items-start px-3 py-3 text-left font-normal', 'sm')}>
                  <span className="font-semibold">{card.subject}</span>
                  <span className="text-xs text-textTertiary">closed</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageFrame>
  )
}
