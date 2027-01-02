import { memo, type ReactNode, useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { Navigate, useLocation, useMatch, useParams } from 'react-router-dom'

import { BoardColumn } from '@/app/board/BoardPage'
import { useBoardDrop } from '@/app/board/board-drop'
import { archivePlace, listAllows, useBoardCards, useBoardQuery, useDrawnCards, useForgetBoardSearch } from '@/app/board/board-search'
import { BoardTitle } from '@/app/board/catalog'
import { NewThreadDialog } from '@/app/board/compose'
import { useArchive, useBoardEvents, useListedBoard, useListOnReturn, useThreadPosts, useThreads } from '@/app/board/data'
import { resumeWaiting } from '@/app/board/drafts'
import { BoardError, failureOf } from '@/app/board/failure'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { useFilters } from '@/app/board/prefs'
import { threadCounts } from '@/app/board/last-post'
import { PhoneBoard, PhoneBoardBar, PhoneBoardBones } from '@/app/board/phone-board'
import { openedThread } from '@/app/board/lead'
import { PhoneThreadBar } from '@/app/board/phone-thread'
import { type GallerySpot, keptSpot, spotAt, threadMedia } from '@/app/board/post-media'
import { BoardBones, PHONE_STAGE, PhoneThreadBones, STAGE, TitleBone } from '@/app/board/skeleton'
import { firstInView, PicturesButton, ThreadGallery } from '@/app/board/thread-gallery'
import { ThreadCounts } from '@/app/board/thread-counts'
import { ThreadStar } from '@/app/board/star-button'
import { useForgetThreadSearch } from '@/app/board/thread-search'
import { ThreadPage } from '@/app/board/ThreadPage'
import { ThreadSidebar } from '@/app/board/ThreadSidebar'
import { ViewMenu } from '@/app/board/view-menu'
import { arrange, useViewPrefs } from '@/app/board/view-prefs'
import { BoardField } from '@/app/search/desk-search'
import { PhoneBoardUnder } from '@/app/search/phone-search'
import { onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms'
import { coverAgain } from '@/infra/covered-pictures'
import { starredOf } from '@/infra/favorites'
import { useIsMobile } from '@/infra/mobile'
import { useTabTitle } from '@/infra/use-tab-title'
import type { FileDropHandlers } from '@/shared-components/FileDrop'
import { RAIL_BUTTON } from '@/shared-components/FriendsSkeleton'
import { MediaView } from '@/shared-components/MediaView'
import { PageFrame } from '@/shared-components/PageFrame'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'

const Thread = memo(ThreadPage)

const SEARCH_MIN = 'min-w-[212px]'

export function BoardStage() {
  const { board: slug = '', slug: threadSlug = '' } = useParams()
  const archive = !!useMatch('/board/:board/archive')
  const thread = !archive && threadSlug ? threadSlug : ''
  const open = thread.length > 0
  const mobile = useIsMobile()
  const location = useLocation()
  const [composing, setComposing] = useState<{ board: string; file: File | null } | null>(null)
  const drop = useBoardDrop(`${slug}/${threadSlug}/${archive}`, (file) => setComposing({ board: slug, file }))
  const listed = useListedBoard(slug)
  const { filters, ready } = useFilters()
  const prefs = useViewPrefs()
  const active = useThreads(slug)
  const archived = useArchive(slug, archive)
  const posts = useThreadPosts(slug, thread)
  const listedCard = [...active.cards, ...archived.cards].find((card) => card.slug === thread)
  const subject = posts.thread?.subject ?? listedCard?.subject
  const place = `${slug}/${thread}`
  const searchPlace = archive ? archivePlace(slug) : slug
  const query = useBoardQuery(searchPlace)
  useForgetBoardSearch(slug)
  const source = archive ? archived.cards : active.cards
  const allowedCards = useMemo(() => (mobile || !ready ? [] : source.filter((card) => card.slug === thread || listAllows(card, filters))), [mobile, ready, source, thread, filters])
  const list = useBoardCards({ board: slug, archive, unloaded: archived.unloaded, query: mobile ? '' : query, cards: allowedCards, prefs, keep: thread, filters })
  const { drawn, grow } = useDrawnCards(list, slug, searchPlace, prefs.view === 'list' && !archive ? Math.ceil(window.innerHeight / 90) : Math.ceil(window.innerHeight / 200) * 6)
  const phoneCards = useMemo(() => (mobile && ready ? arrange(source.filter((card) => listAllows(card, filters)), prefs) : []), [mobile, ready, source, filters, prefs])
  const [gallery, setGallery] = useState<{ place: string; start: GallerySpot; same: () => boolean } | null>(null)
  if (gallery && gallery.place !== place) setGallery(null)
  const [kept, setKept] = useState<{ place: string; spot: GallerySpot } | null>(null)
  if (kept && kept.place !== place) setKept(null)
  const closeGallery = (spot?: GallerySpot) => {
    setGallery(null)
    if (spot && gallery?.same()) setKept({ place, spot })
  }
  const [shot, setShot] = useState<{ place: string; id: string } | null>(null)
  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        setGallery(null)
        setKept(null)
        setShot(null)
      }),
    []
  )
  const shotPlace = `${searchPlace}/${thread}`
  useLayoutEffect(() => coverAgain, [shotPlace])
  if (shot && shot.place !== shotPlace) setShot(null)
  const showShot = useCallback((id: string) => setShot({ place: shotPlace, id }), [shotPlace])
  const shots = threadMedia(posts.thread?.posts ?? [])
  const pictures = shots.length > 0 && <PicturesButton phone={mobile} onOpen={() => setGallery({ place, same: sameAccount(), start: kept ? keptSpot(shots, kept.spot) : spotAt(shots, firstInView(shots)) })} />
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
    <BoardTitle board={board} subject={open ? <span className="block min-w-0 truncate text-lg font-semibold leading-none">{subject && signPieces(subject)}</span> : undefined} />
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
        <ThreadGallery key={place} shots={shots} start={gallery.start} rest={!!posts.thread?.hasMoreAfter} more={posts.more} loadMore={posts.loadMore} onClose={closeGallery} />
      )}
      {shot?.place === shotPlace && <MediaView items={[{ kind: 'picture', id: shot.id }]} at={0} onClose={() => setShot(null)} />}
      {board && composing?.board === slug && (
        <NewThreadDialog key={slug} board={slug} boardTitle={board.title} postMax={board.postMax ?? 2000} initialFile={composing.file} onClose={() => setComposing(null)} />
      )}
    </>
  )
  if (mobile) {
    const phoneTotal = !listReady || listFailure || (archive && archived.unloaded) ? null : source.length
    return withComposer(
      <PageFrame
        fit
        titleId={titleId}
        phoneBar={open ? <PhoneThreadBar board={board} place={place}>{late && pictures}{star}{!late && pictures}</PhoneThreadBar> : <PhoneBoardBar key={searchPlace} place={searchPlace} board={board} archive={archive} shown={phoneCards.length} total={phoneTotal} onCompose={() => setComposing({ board: slug, file: null })} />}
      >
        <div className={PHONE_STAGE}>
          {open && board ? (
            <div key="thread" className="contents">
              <Thread phone spec={board} />
            </div>
          ) : open ? (
            <PhoneThreadBones />
          ) : board ? (
            <PhoneBoardUnder key={searchPlace} place={searchPlace} page={board}>
              <PhoneBoard key={location.key} place={`${searchPlace} ${location.key}`} hue={board.hue} threads={archive ? board.archived : board.threads} loading={!listReady} failed={!!listFailure || (archive && archived.missing)} cards={phoneCards} total={source.length} unloaded={archive && archived.unloaded} more={archive && archived.more} next={archived.next} />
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
  const search = open ? undefined : (
    <div inert={!board} className="flex min-w-0 flex-1">
      <BoardField board={board} place={searchPlace} />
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
      <PageFrame
        wide
        shell
        fit
        boardHead
        titleId={titleId}
        title={title ?? <TitleBone />}
        aside={open ? undefined : tools(0, null)}
        search={search}
        searchMin={searchMin}
      >
        <div className={STAGE}>
          <BoardBones open={open} archive={archive} threads={board && (archive ? board.archived : board.threads)} />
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
        {board && drop.refusal}
      </PageFrame>,
      board ? drop.handlers : undefined
    )
  }
  const listLoading = !listReady
  const picturesPlace = !posts.thread && !!listedCard && (listedCard.images > 0 || listedCard.video) && <span aria-hidden className={RAIL_BUTTON} />
  const aside = open && (
    <div className="flex items-center gap-3">
      <ThreadCounts counts={threadCounts(posts.thread, listedCard, posts.fresh)} />
      {star || <span aria-hidden className={RAIL_BUTTON} />}
      {pictures || picturesPlace}
    </div>
  )
  const total = listFailure ? null : source.length
  return withComposer(
    <PageFrame
      wide
      shell
      fit
      boardHead
      titleId={titleId}
      title={title}
      aside={aside || tools(list.cards.length, archive && list.words ? null : total)}
      search={search}
      searchMin={searchMin}
    >
      <div className={STAGE}>
        <BoardColumn
          board={board}
          place={searchPlace}
          list={list}
          drawn={drawn}
          grow={grow}
          total={total}
          archivedPage={archive}
          open={open && !mobile}
          tuck={open && mobile}
          onPicture={showShot}
        >
          <ThreadSidebar
            board={board}
            list={list}
            shown={drawn}
            total={total}
            currentSlug={thread}
            catalog={!open || mobile}
            loading={listLoading}
          />
        </BoardColumn>
        {open && (
          <div key="thread" className="flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full">
            <Thread spec={board} />
          </div>
        )}
      </div>
      {listErrorBox}
      {drop.refusal}
    </PageFrame>,
    open ? undefined : drop.handlers
  )
}
