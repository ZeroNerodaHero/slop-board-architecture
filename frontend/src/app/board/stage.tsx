import { RiArrowDownSLine } from '@remixicon/react'
import { useState } from 'react'
import { Navigate, useMatch, useParams } from 'react-router-dom'

import { BoardColumn } from '@/app/board/BoardPage'
import { BoardTitle, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { useArchive, useBoardEvents, useListedBoard, useThreadPosts, useThreads } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { BoardSkeleton, STAGE } from '@/app/board/skeleton'
import { ThreadPage } from '@/app/board/ThreadPage'
import { ThreadSidebar } from '@/app/board/ThreadSidebar'
import { ViewMenu } from '@/app/board/view-menu'
import { arrange, useViewPrefs } from '@/app/board/view-prefs'
import { allows } from '@/contracts/board-filters'
import { useIsMobile } from '@/infra/mobile'
import { useTabTitle } from '@/infra/use-tab-title'
import { PageFrame } from '@/shared-components/PageFrame'

export function BoardStage() {
  const { board: slug = '', slug: threadSlug = '' } = useParams()
  const archive = !!useMatch('/board/:board/archive')
  const thread = !archive && threadSlug ? threadSlug : ''
  const open = thread.length > 0
  const mobile = useIsMobile()
  const [listOpen, setListOpen] = useState(false)
  const listed = useListedBoard(slug)
  const { filters, ready } = useFilters()
  const prefs = useViewPrefs()
  const query = useBoardQuery(slug)
  const active = useThreads(slug)
  const archived = useArchive(slug, archive)
  const posts = useThreadPosts(slug, thread)
  const subject = posts.thread?.subject
  useBoardEvents(slug, thread)
  const board = listed.board ?? posts.board ?? archived.board
  const lead = open ? subject : archive ? 'archive' : null
  useTabTitle(board ? (lead ? `${lead} · /${board.title}/` : `/${board.title}/`) : null)
  const listFailure = active.failure ?? archived.failure
  const titleId = open ? 'thread-title' : 'board-title'
  const error = board ? null : (listed.failure ?? posts.failure)
  const failure = error ? failureOf(error) : null
  const gone = !board && !failure && listed.loaded && (open ? posts.missing : !archive || archived.missing)
  if (gone) return <Navigate to="/board" replace />
  const title = board && (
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
  )
  const listError = listFailure ? failureOf(listFailure) : null
  const listErrorBox = listError && (
    <BoardError
      id="threads-failed"
      retry
      words={listError}
      onClose={() => {
        if (active.failure) void active.retry()
        if (archived.failure) void archived.retry()
      }}
    />
  )
  if (!board || (!open && !(ready && (archive ? archived.settled : active.settled)))) {
    return (
      <>
        <BoardSkeleton title={title} titleId={titleId} open={open} archive={archive} mobile={mobile} />
        {failure && (
          <BoardError
            id="board-failed"
            retry
            words={failure}
            onClose={() => {
              void listed.retry()
              if (open) void posts.retry()
            }}
          />
        )}
        {listErrorBox}
      </>
    )
  }
  const listLoading = !ready || !active.settled
  const total = listFailure ? null : (archive ? archived.cards : active.cards).length
  const cards = arrange(
    (ready ? (archive ? archived.cards : active.cards) : []).filter(
      (card) => (card.slug === thread || allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`)) && threadMatches(query, card, thread)
    ),
    prefs
  )
  return (
    <PageFrame
      wide
      shell
      fit
      boardHead
      titleId={titleId}
      title={title}
    >
      <div className={STAGE}>
        <BoardColumn
          board={board}
          archivedPage={archive}
          open={open && !mobile}
          tuck={open && mobile}
          tools={open ? undefined : <ViewMenu archived={archive} shown={cards.length} total={total} />}
        >
          <ThreadSidebar
            board={board}
            active={cards}
            total={total}
            currentSlug={thread}
            catalog={!open || mobile}
            loading={listLoading}
          />
        </BoardColumn>
        {open && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full">
            <ThreadPage spec={board} cards={cards} total={total} loading={listLoading} listOpen={listOpen} onList={setListOpen} />
          </div>
        )}
      </div>
      {listErrorBox}
    </PageFrame>
  )
}
