import { RiArrowDownSLine } from '@remixicon/react'
import { useState } from 'react'
import { useMatch, useParams } from 'react-router-dom'

import { BoardColumn } from '@/app/board/BoardPage'
import { BoardTitle, boardMotion, useBoardBanner } from '@/app/board/catalog'
import { kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { ThreadPage } from '@/app/board/ThreadPage'
import { ThreadSidebar } from '@/app/board/ThreadSidebar'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS } from '@/contracts/model'
import { useIsMobile } from '@/infra/mobile'
import { PageFrame } from '@/shared-components/PageFrame'

export function BoardStage() {
  const { board: slug = '', slug: threadSlug = '' } = useParams()
  const archive = !!useMatch('/board/:board/archive')
  const thread = !archive && threadSlug ? threadSlug : ''
  const open = thread.length > 0
  const motion = boardMotion()
  const mobile = useIsMobile()
  const [listOpen, setListOpen] = useState(false)
  const board = BOARDS.find((item) => item.slug === slug)
  const banner = useBoardBanner(slug, !open)
  useBoardVersion()
  const { filters } = useFilters()
  if (!board) return null
  const lists = getThreads(slug)
  const cards = (archive ? lists.archived : lists.active).filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`))
  const color = `rgb(${board.accent.join(' ')})`
  return (
    <PageFrame
      wide
      shell
      noGoLive
      fit
      boardHead
      backTo={open ? `/board/${slug}` : undefined}
      viewTransition={open && motion}
      titleId={open ? 'thread-title' : 'board-title'}
      title={
        <BoardTitle
          board={board}
          banner={banner}
          subject={
            open ? (
              <>
                <span className="hidden min-w-0 truncate text-lg font-semibold leading-none lg:block">{cards.find((card) => card.slug === thread)?.subject}</span>
                <button
                  type="button"
                  id="thread-list-open"
                  aria-haspopup="dialog"
                  aria-expanded={listOpen}
                  className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1 rounded-control border border-transparent text-left text-lg font-semibold leading-none outline-none focus-visible:border-primaryBlue lg:hidden"
                  onClick={() => setListOpen(true)}
                >
                  <span className="min-w-0 truncate">{cards.find((card) => card.slug === thread)?.subject}</span>
                  <RiArrowDownSLine aria-hidden size={16} className="shrink-0" />
                </button>
              </>
            ) : undefined
          }
        />
      }
    >
      <div className="flex h-full min-h-0 items-stretch gap-6 max-md:block max-md:h-[calc(100dvh-var(--page-top,5.5rem))]">
        <BoardColumn slug={slug} archivedPage={archive} open={open && !mobile} motion={motion && !mobile}>
          <ThreadSidebar
            board={slug}
            active={cards}
            currentSlug={thread}
            color={color}
            accent={board.accent}
            catalog={!open || mobile}
          />
        </BoardColumn>
        {open && (
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full"
            style={motion && !mobile ? { viewTransitionName: 'thread-pane' } : undefined}
          >
            <ThreadPage embedded listOpen={listOpen} onList={setListOpen} />
          </div>
        )}
      </div>
    </PageFrame>
  )
}
