import { RiArrowLeftSLine, RiListUnordered } from '@remixicon/react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { PostImageView, ReplyComposer } from '@/app/board/compose'
import { kept, useFilters, WatchButton } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { ThreadListSheet, ThreadSidebar } from '@/app/board/ThreadSidebar'
import { getThread } from '@/contracts/get-thread'
import { getThreads } from '@/contracts/get-threads'
import { Button, buttonClassName } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

function PostBody({ text, postIds }: { text: string; postIds: Set<number> }) {
  const parts = text.split(/(>>\d+)/g)
  return (
    <p className="mt-2.5 whitespace-pre-wrap text-[15px] leading-relaxed text-textPrimary">
      {parts.map((part, i) => {
        const match = /^>>(\d+)$/.exec(part)
        if (!match) return <Fragment key={i}>{part}</Fragment>
        const target = Number(match[1])
        if (!postIds.has(target)) return <Fragment key={i}>{part}</Fragment>
        return (
          <a
            key={i}
            href={`#p${target}`}
            className="rounded-control font-code text-sm text-primaryBlue hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
            onClick={(e) => {
              e.preventDefault()
              const el = document.getElementById(`p${target}`)
              if (!el) return
              el.scrollIntoView({ block: 'center', behavior: 'smooth' })
              el.dataset.hit = '1'
              window.setTimeout(() => {
                delete el.dataset.hit
              }, 1600)
            }}
          >
            {part}
          </a>
        )
      })}
    </p>
  )
}

export function ThreadPage() {
  const { board = '', slug = '' } = useParams()
  useBoardVersion()
  const now = useNow()
  const { filters } = useFilters()
  const found = getThread(board, slug).thread
  const lists = getThreads(board)
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [listOpen, setListOpen] = useState(false)
  const quoteRef = useRef<((id: number) => void) | null>(null)

  useEffect(() => {
    const id = window.location.hash.replace('#', '')
    if (!id) {
      window.scrollTo({ top: 0 })
      return
    }
    const el = document.getElementById(id)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.dataset.hit = '1'
    const timer = window.setTimeout(() => {
      delete el.dataset.hit
    }, 1600)
    return () => window.clearTimeout(timer)
  }, [board, slug])

  if (!found) return <Navigate to={`/board/${board}`} replace />
  const thread = found
  const active = lists.active.filter((card) => card.slug === slug || kept(filters, board, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => card.slug === slug || kept(filters, board, card.subject))
  const postIds = new Set(thread.posts.map((post) => post.id))
  const replies = Math.max(0, thread.posts.length - 1)
  const images = thread.posts.filter((post) => post.image).length
  const closed = thread.closed || thread.archived

  return (
    <PageFrame wide shell title={thread.subject} titleId="thread-title">
      <div className="flex items-start gap-6">
        <ThreadSidebar board={board} active={active} archived={archived} currentSlug={slug} />
        <div className="min-w-0 flex-1 max-w-4xl">
          <div className="mb-4 flex items-center gap-2 text-xs text-textSecondary">
            <Link to={`/board/${board}`} className={buttonClassName('secondary', 'gap-0.5 px-2.5 py-1 text-xs lg:hidden', 'sm')}>
              <RiArrowLeftSLine aria-hidden size={15} />/{board}/
            </Link>
            <Button id="thread-list-open" size="sm" onClick={() => setListOpen(true)} className="gap-1.5 px-2.5 py-1 text-xs lg:hidden">
              <RiListUnordered aria-hidden size={15} />
              threads
            </Button>
            <span className="tabular-nums text-textTertiary max-lg:hidden">
              {replies} {replies === 1 ? 'reply' : 'replies'} · {images} {images === 1 ? 'image' : 'images'}
            </span>
            <span className="ml-auto">
              <WatchButton board={board} slug={slug} />
            </span>
          </div>
          <ol id="thread" className="flex flex-col gap-3">
            {thread.posts.map((post, index) => (
              <li
                key={post.id}
                id={`p${post.id}`}
                className={cn(
                  'scroll-mt-24 rounded-card border border-primaryStroke bg-backgroundSecondary transition-colors duration-150 data-[hit]:bg-primaryBlue/10',
                  index === 0 ? 'border-l-4 border-l-primaryBlue p-4 max-md:p-3' : 'p-3.5 max-md:p-3'
                )}
              >
                <header className="flex flex-wrap items-center gap-2 text-xs text-textTertiary">
                  <span className="font-code text-textSecondary">{post.anon}</span>
                  {post.trip && <span className="font-code text-textPrimary">!!{post.trip}</span>}
                  {post.you && <span className="font-semibold text-primaryBlue">(you)</span>}
                  <Tooltip content={new Date(post.at).toLocaleString()}>
                    <time dateTime={new Date(post.at).toISOString()} className="tabular-nums">
                      {ago(new Date(post.at).toISOString(), now)}
                    </time>
                  </Tooltip>
                  {closed ? (
                    <span className="ml-auto font-code tabular-nums">#{post.id}</span>
                  ) : (
                    <Tooltip content="quote">
                      <button
                        type="button"
                        onClick={() => quoteRef.current?.(post.id)}
                        className="ml-auto rounded-control border border-transparent px-1.5 py-0.5 font-code tabular-nums text-textTertiary transition-colors duration-100 hover:border-primaryStroke hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
                      >
                        #{post.id}
                      </button>
                    </Tooltip>
                  )}
                </header>
                {post.image && (
                  <PostImageView
                    image={post.image}
                    variant={index === 0 ? 'op' : 'reply'}
                    expanded={!!expanded[post.id]}
                    onToggle={() => setExpanded((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
                  />
                )}
                {post.text && <PostBody text={post.text} postIds={postIds} />}
              </li>
            ))}
          </ol>
          {closed ? (
            <p className="mt-5 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-6 text-center text-sm font-semibold text-textSecondary">
              comments closed
            </p>
          ) : (
            <ReplyComposer key={`${board}:${slug}`} board={board} slug={slug} quoteRef={quoteRef} />
          )}
        </div>
      </div>
      {listOpen && <ThreadListSheet board={board} active={active} archived={archived} currentSlug={slug} onClose={() => setListOpen(false)} />}
    </PageFrame>
  )
}
