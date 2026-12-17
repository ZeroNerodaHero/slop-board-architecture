import { RiArrowDownSLine } from '@remixicon/react'
import { useState } from 'react'
import { Navigate, useMatch, useParams } from 'react-router-dom'

import { BoardColumn } from '@/app/board/BoardPage'
import { BoardTitle, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { useArchive, useBoardEvents, useListedBoard, useThreadPosts, useThreads } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { useFilters } from '@/app/board/prefs'
import { ThreadPage } from '@/app/board/ThreadPage'
import { ThreadSidebar } from '@/app/board/ThreadSidebar'
import { allows } from '@/contracts/board-filters'
import { useIsMobile } from '@/infra/mobile'
import { PageFrame } from '@/shared-components/PageFrame'

export function BoardStage() {
  const { board: slug = '', slug: threadSlug = '' } = useParams()
  const archive = !!useMatch('/board/:board/archive')
  const thread = !archive && threadSlug ? threadSlug : ''
  const open = thread.length > 0
  const mobile = useIsMobile()
  const [listOpen, setListOpen] = useState(false)
  const listed = useListedBoard(slug)
  const { filters } = useFilters()
  const query = useBoardQuery(slug)
  const active = useThreads(slug)
  const archived = useArchive(slug, archive)
  const posts = useThreadPosts(slug, thread)
  const subject = posts.thread?.subject
  useBoardEvents(slug, thread)
  const board = listed.board ?? posts.board ?? archived.board
  const listFailure = active.failure ?? archived.failure
  const listError = listFailure ? failureOf(listFailure) : null
  if (!board) {
    const error = listed.failure ?? posts.failure
    const failure = error ? failureOf(error) : null
    if (failure)
      return (
        <BoardError
          id="board-failed"
          words={failure}
          onClose={() => {
            void listed.retry()
            if (open) void posts.retry()
          }}
        />
      )
    const gone = listed.loaded && (open ? posts.missing : !archive || archived.missing)
    return gone ? <Navigate to="/" replace /> : null
  }
  const cards = (archive ? archived.cards : active.cards).filter(
    (card) => (card.slug === thread || allows(filters, `${card.subject} ${card.excerpt}`)) && threadMatches(query, card, thread)
  )
  return (
    <PageFrame
      wide
      shell
      fit
      boardHead
      titleId={open ? 'thread-title' : 'board-title'}
      title={
        <BoardTitle
          board={board}
          subject={
            open ? (
              <>
                <span className="hidden min-w-0 truncate text-lg font-semibold leading-none lg:block">{subject}</span>
                <button
                  type="button"
                  id="thread-list-open"
                  aria-haspopup="dialog"
                  aria-expanded={listOpen}
                  className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1 rounded-control border border-transparent text-left text-lg font-semibold leading-none outline-none focus-visible:border-primaryBlue lg:hidden"
                  onClick={() => setListOpen(true)}
                >
                  <span className="min-w-0 truncate">{subject}</span>
                  <RiArrowDownSLine aria-hidden size={16} className="shrink-0" />
                </button>
              </>
            ) : undefined
          }
        />
      }
    >
      <div className="flex h-full min-h-0 items-stretch gap-6 overflow-clip max-md:block max-md:h-[calc(100dvh-var(--page-top,5.5rem))]">
        <BoardColumn board={board} archivedPage={archive} open={open && !mobile} tuck={open && mobile}>
          <ThreadSidebar
            board={board}
            active={cards}
            currentSlug={thread}
            catalog={!open || mobile}
          />
        </BoardColumn>
        {open && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full">
            <ThreadPage spec={board} cards={cards} listOpen={listOpen} onList={setListOpen} />
          </div>
        )}
      </div>
      {listError && (
        <BoardError
          id="threads-failed"
          words={listError}
          onClose={() => {
            if (active.failure) void active.retry()
            if (archived.failure) void archived.retry()
          }}
        />
      )}
    </PageFrame>
  )
}
