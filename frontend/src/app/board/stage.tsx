import { RiArrowDownSLine } from '@remixicon/react'
import { type ReactNode, useState } from 'react'
import { Navigate, useLocation, useMatch, useParams } from 'react-router-dom'

import { BoardColumn } from '@/app/board/BoardPage'
import { useBoardDrop } from '@/app/board/board-drop'
import { BoardTitle, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { NewThreadDialog } from '@/app/board/compose'
import { useArchive, useBoardEvents, useListedBoard, useListOnReturn, useThreadPosts, useThreads } from '@/app/board/data'
import { resumeWaiting } from '@/app/board/drafts'
import { BoardError, failureOf } from '@/app/board/failure'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { threadCounts } from '@/app/board/last-post'
import { PhoneBoard, PhoneBoardBar, PhoneBoardBones } from '@/app/board/phone-board'
import { openedThread } from '@/app/board/lead'
import { PhoneThreadBar } from '@/app/board/phone-thread'
import { threadMedia } from '@/app/board/post-media'
import { BoardSkeleton, PHONE_STAGE, PhoneThreadBones, STAGE } from '@/app/board/skeleton'
import { firstInView, PicturesButton, ThreadGallery } from '@/app/board/thread-gallery'
import { ThreadCounts } from '@/app/board/thread-counts'
import { ThreadStar } from '@/app/board/star-button'
import { useForgetThreadSearch } from '@/app/board/thread-search'
import { ThreadPage } from '@/app/board/ThreadPage'
import { ThreadSidebar } from '@/app/board/ThreadSidebar'
import { ViewMenu } from '@/app/board/view-menu'
import { arrange, useViewPrefs } from '@/app/board/view-prefs'
import { DeskArea, DeskSearch } from '@/app/search/desk-search'
import { PhoneBoardUnder } from '@/app/search/phone-search'
import { allows } from '@/contracts/board-filters'
import { starredOf } from '@/infra/favorites'
import { useIsMobile } from '@/infra/mobile'
import { useTabTitle } from '@/infra/use-tab-title'
import type { FileDropHandlers } from '@/shared-components/FileDrop'
import { RAIL_BUTTON } from '@/shared-components/FriendsSkeleton'
import { PageFrame } from '@/shared-components/PageFrame'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'

const SEARCH_MIN = 'min-w-[212px]'

export function BoardStage() {
  const { board: slug = '', slug: threadSlug = '' } = useParams()
  const archive = !!useMatch('/board/:board/archive')
  const thread = !archive && threadSlug ? threadSlug : ''
  const open = thread.length > 0
  const mobile = useIsMobile()
  const location = useLocation()
  const [listOpen, setListOpen] = useState(false)
  const [found, setFound] = useState<string | null>(null)
  const covered = found !== null
  const [composing, setComposing] = useState<{ board: string; file: File | null } | null>(null)
  const drop = useBoardDrop((file) => setComposing({ board: slug, file }))
  const listed = useListedBoard(slug)
  const { filters, ready } = useFilters()
  const prefs = useViewPrefs()
  const query = useBoardQuery(slug)
  const active = useThreads(slug)
  const archived = useArchive(slug, archive)
  const posts = useThreadPosts(slug, thread)
  const listedCard = [...active.cards, ...archived.cards].find((card) => card.slug === thread)
  const subject = posts.thread?.subject ?? listedCard?.subject
  const place = `${slug}/${thread}`
  const searchPlace = archive ? `${slug}/archive` : slug
  const [gallery, setGallery] = useState<{ place: string; start: number } | null>(null)
  if (gallery && gallery.place !== place) setGallery(null)
  const shots = threadMedia(posts.thread?.posts ?? [])
  const pictures = shots.length > 0 && <PicturesButton phone={mobile} onOpen={() => setGallery({ place, start: firstInView(shots) })} />
  const starred = posts.thread && posts.board && starredOf(openedThread(posts.board, thread, posts.thread))
  const star = starred && <ThreadStar key={place} phone={mobile} thread={starred} newest={posts.thread?.posts.at(-1)?.id} />
  const [headed, setHeaded] = useState({ place: '', pictured: false })
  if (starred && headed.place !== place) setHeaded({ place, pictured: shots.length > 0 })
  const late = !!starred && !headed.pictured
  useBoardEvents(slug, thread)
  useListOnReturn(slug, !open && !archive)
  useForgetThreadSearch(place)
  const board = listed.board ?? posts.board ?? archived.board
  const listReady = ready && (archive ? archived.settled : active.settled)
  const listShown = !!board && (mobile ? !open : open || listReady)
  const resuming = listShown && !(mobile && archive) && resumeWaiting(slug) !== null
  if (resuming && composing?.board !== slug) setComposing({ board: slug, file: null })
  else if (composing && mobile && open) setComposing(null)
  else if (composing && composing.board !== slug) setComposing(mobile || !listShown ? null : { ...composing, board: slug })
  const lead = open ? subject : archive ? 'archive' : null
  useTabTitle(board ? (lead ? `${lead} · /${board.title}/` : `/${board.title}/`) : null)
  const listFailure = archive ? archived.failure : mobile && open ? null : active.failure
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
            <span className="hidden min-w-0 truncate text-lg font-semibold leading-none lg:block">{subject && signPieces(subject)}</span>
            <button
              type="button"
              id="thread-list-open"
              aria-haspopup="dialog"
              aria-expanded={listOpen}
              className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1 rounded-control border border-transparent text-left text-lg font-semibold leading-none outline-none focus-visible:border-primaryBlue lg:hidden"
              onClick={() => setListOpen(true)}
            >
              <span className="min-w-0 truncate">{subject && signPieces(subject)}</span>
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
      onClose={() => void (archive ? archived : active).retry()}
    />
  )
  const withComposer = (page: ReactNode, drops?: FileDropHandlers) => (
    <>
      <div className="contents" {...drops}>
        {page}
      </div>
      {gallery?.place === place && (
        <ThreadGallery key={place} shots={shots} start={gallery.start} rest={!!posts.thread?.hasMoreAfter} more={posts.more} loadMore={posts.loadMore} onClose={() => setGallery(null)} />
      )}
      {board && composing?.board === slug && (
        <NewThreadDialog key={slug} board={slug} boardTitle={board.title} postMax={board.postMax ?? 2000} initialFile={composing.file} onClose={() => setComposing(null)} />
      )}
    </>
  )
  if (mobile) {
    return withComposer(
      <PageFrame
        fit
        titleId={titleId}
        phoneBar={open ? <PhoneThreadBar board={board} place={place}>{late && pictures}{star}{!late && pictures}</PhoneThreadBar> : <PhoneBoardBar key={searchPlace} place={searchPlace} board={board} archive={archive} onCompose={() => setComposing({ board: slug, file: null })} />}
      >
        <div className={PHONE_STAGE}>
          {open && board ? (
            <div key="thread" className="contents">
              <ThreadPage phone spec={board} cards={[]} total={null} loading={false} listOpen={false} onList={setListOpen} />
            </div>
          ) : open ? (
            <PhoneThreadBones />
          ) : board ? (
            <PhoneBoardUnder key={searchPlace} place={searchPlace} page={board}>
              <PhoneBoard key={location.key} place={`${searchPlace} ${location.key}`} loading={!listReady} failed={!!listFailure} cards={archive ? archived.cards : active.cards} more={archive && archived.more} next={archived.next} />
            </PhoneBoardUnder>
          ) : (
            <PhoneBoardBones />
          )}
        </div>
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
      </PageFrame>
    )
  }
  const search = (
    <div inert={!board} className="flex min-w-0 flex-1">
      <DeskSearch page={board} />
    </div>
  )
  const searchMin = open ? undefined : SEARCH_MIN
  const tools = (shown: number, total: number | null) => (
    <div id="board-tools" className="flex gap-2">
      <div inert={!listReady} className="flex">
        <ViewMenu archived={archive} shown={shown} total={total} />
      </div>
      <div inert={!board} className="flex">
        <NewThreadButton dropping={drop.over} onClick={() => setComposing({ board: slug, file: null })} className={cn(RAIL_BUTTON, 'max-md:h-11 max-md:w-11')} />
      </div>
    </div>
  )
  if (!board || (!open && !listReady)) {
    return withComposer(
      <>
        <BoardSkeleton title={title} titleId={titleId} open={open} archive={archive} mobile={mobile} board={board} aside={open ? undefined : tools(0, null)} search={search} searchMin={searchMin} />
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
        {board && drop.refusal}
      </>,
      board ? drop.handlers : undefined
    )
  }
  const listLoading = !listReady
  const picturesPlace = !posts.thread && !!listedCard && (listedCard.images > 0 || listedCard.video) && <span aria-hidden className={RAIL_BUTTON} />
  const aside = open && (
    <div className="flex items-center gap-3">
      {late && pictures}
      {star}
      <ThreadCounts counts={threadCounts(posts.thread, listedCard, posts.fresh)} />
      {!late && (pictures || picturesPlace)}
    </div>
  )
  const total = listFailure ? null : (archive ? archived.cards : active.cards).length
  const cards = arrange(
    (ready ? (archive ? archived.cards : active.cards) : []).filter(
      (card) => (card.slug === thread || allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`)) && (!open || threadMatches(query, card, thread))
    ),
    prefs
  )
  return withComposer(
    <PageFrame
      wide
      shell
      fit
      boardHead
      titleId={titleId}
      title={title}
      aside={aside || tools(cards.length, total)}
      search={search}
      searchMin={searchMin}
    >
      <div className={cn(STAGE, covered && 'relative')}>
        <BoardColumn board={board} archivedPage={archive} open={open && !mobile} under={covered} tuck={open && mobile}>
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
          <div key="thread" inert={covered} className={cn('flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full', covered && 'isolate')}>
            <ThreadPage spec={board} cards={cards} total={total} loading={listLoading} listOpen={listOpen} onList={setListOpen} />
          </div>
        )}
        {open && <DeskArea key="results" over page={board} onTitle={setFound} />}
      </div>
      {listErrorBox}
      {drop.refusal}
    </PageFrame>,
    open ? undefined : drop.handlers
  )
}
