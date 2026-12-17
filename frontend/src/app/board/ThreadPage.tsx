import { RiArrowDownSLine, RiFlagLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'

import { BoardDropZone, ReplyComposer, type ReplyTarget } from '@/app/board/compose'
import { boardKeys, useAsks, useBoard, useMine, useThreadEvents, useThreadPosts, useThreads } from '@/app/board/data'
import { useFilters } from '@/app/board/prefs'
import { BoardTitle, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { BoardFile } from '@/app/board/FileCard'
import { useHumanTokens } from '@/app/board/human'
import { AuthorMark, backlinkCount, PostText } from '@/app/board/quotes'
import { ThreadListSheet, ThreadSidebar } from '@/app/board/ThreadSidebar'
import { ask, askedPosts } from '@/contracts/ask'
import { allows } from '@/contracts/board-filters'
import type { Author, Post } from '@/contracts/model'
import { ApiError, messageOf } from '@/infra/api'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { chatStyleAtom } from '@/infra/atoms/settings-atoms'
import { COMPOSER_BOTTOM } from '@/infra/mobile'
import { pictureSrc } from '@/infra/chat-video'
import { pictureKey, type Sender } from '@/infra/media-gallery'
import { boxStyle } from '@/infra/picture-size'
import { queryClient } from '@/infra/query-client'
import { Badge } from '@/shared-components/Badge'
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer'
import { clock, LineActions, ReplyQuote, stamp } from '@/shared-components/ChatLine'
import { ACTIONS_HIDDEN, ACTIONS_SHOWN, useLongPress } from '@/shared-components/ChatLineParts'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { MediaBox } from '@/shared-components/MediaBox'
import { OpenMediaContext, useOpenMedia } from '@/shared-components/media-context'
import { MediaView } from '@/shared-components/MediaView'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { PageFrame } from '@/shared-components/PageFrame'
import { Tooltip } from '@/shared-components/Tooltip'
import { PersonCard } from '@/shared-components/PersonCard'
import { usePeek } from '@/shared-components/peek'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { cn } from '@/utils/cn'

const PEEK_MS = 200
const THUMB_MAX = [360, 150] as const
const OLDER_PX = 400

function ThreadImages({ post, at, total }: { post: Post; at: number; total: number }) {
  const open = useOpenMedia()
  if (post.images.length === 0) return null
  return (
    <span className="mt-1 flex max-w-full flex-wrap items-start gap-1">
      {post.images.map((image, i) => (
        <button
          key={image.id}
          type="button"
          aria-label={`open image ${at + i + 1} of ${total}`}
          className="block max-w-full bg-backgroundTertiary cursor-pointer overflow-hidden rounded-card border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none"
          style={boxStyle({ size: image.aspect ? [Math.round(image.aspect * 1000), 1000] : undefined, max: THUMB_MAX })}
          onClick={() => open?.(pictureKey(image.id))}
        >
          <MediaBox src={pictureSrc(image.id)} fit="contain" className="h-full w-full" />
        </button>
      ))}
    </span>
  )
}

function labelOf(post: { author?: Author }): string {
  return post.author?.name ?? 'anonymous'
}

function PostNo({ id, onQuote }: { id: number; onQuote: (id: number) => void }) {
  return (
    <button
      type="button"
      className="shrink-0 rounded-control font-code text-xs text-textTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      onClick={() => onQuote(id)}
    >
      {`No.${id}`}
    </button>
  )
}

function PostWhen({ at }: { at: number }) {
  return (
    <Tooltip content={stamp(at)}>
      <time dateTime={new Date(at).toISOString()} className="shrink-0 font-code text-xs text-textTertiary">
        {clock(at)}
      </time>
    </Tooltip>
  )
}

function PostMeta({ post, onQuote }: { post: Post; onQuote: (id: number) => void }) {
  return (
    <span className="inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
      <PostNo id={post.id} onQuote={onQuote} />
      <PostWhen at={post.at} />
    </span>
  )
}

function AuthorName({ author, post }: { author: Author; post: Post }) {
  const peek = usePeek(PEEK_MS)
  if (!author.verified) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <AuthorMark post={post} />
        <span className="font-semibold text-primaryBlue">{author.name}</span>
      </span>
    )
  }
  const person = { name: author.name, verified: author.verified, oauth_verified: author.oauth_verified, avatar: author.avatar, groups: author.groups }
  return (
    <>
      <span
        className="inline-flex min-w-0 items-center gap-1.5"
        onPointerEnter={(e) => peek.show(e, e.currentTarget.closest('#thread'))}
        onPointerLeave={(e) => peek.leave(e.currentTarget)}
        onFocus={(e) => peek.focus(e, e.currentTarget.closest('#thread'))}
        onBlur={peek.blur}
        onKeyDown={peek.keyDown}
      >
        <AuthorMark post={post} />
        <ProfileLink
          person={person}
          className="rounded-control font-semibold text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          {author.name}
        </ProfileLink>
      </span>
      {author.oauth_verified && <OAuthMark size={14} className="ml-1 align-[-2px]" />}
      {peek.at && <PersonCard id={`post-name-${post.id}`} person={person} at={peek.at} hold={peek.hold} follow />}
    </>
  )
}

function PostLine({
  post,
  me,
  mine,
  asked,
  start,
  total,
  onReply,
  onAsk,
  onReport,
  onJump,
  onQuote,
  known,
  replies,
  op
}: {
  post: Post
  me: string | null
  mine: boolean
  asked: boolean
  start: number
  total: number
  onReply: (post: Post) => void
  onAsk: (id: number) => void
  onReport: (id: number) => void
  onJump: (id: number) => void
  onQuote: (id: number) => void
  known: ReadonlyMap<number, Post>
  replies: number
  op: boolean
}) {
  const { ref: pressRef, handlers: pressHandlers, open: pressed } = useLongPress<HTMLElement>()
  const author = post.author
  const you = !!author && author.name === me
  const reply = post.reply
  return (
    <article
      id={`p${post.id}`}
      data-post={post.id}
      ref={pressRef}
      {...pressHandlers}
      className={cn(
        'group/line relative scroll-mt-[var(--page-top)] border-b border-primaryStroke last:border-b-0 transition-colors duration-100 [-webkit-touch-callout:none] [@media(hover:none)]:select-none',
        op ? 'py-2' : 'py-1.5',
        pressed && 'bg-primaryStroke/15'
      )}
    >
      <span
        data-line-actions
        className={cn(
          'absolute right-2 -top-3.5 z-10 flex items-center overflow-hidden rounded-control border border-primaryStroke bg-backgroundSecondary group-first/line:top-0',
          pressed ? ACTIONS_SHOWN : ACTIONS_HIDDEN
        )}
      >
        <LineActions
          onReply={() => onReply(post)}
          text={post.text}
          menu={[
            ...(mine
              ? []
              : [
                  {
                    key: 'friend',
                    label: asked ? 'request sent' : 'add friend',
                    disabled: asked,
                    flash: asked ? undefined : 'request sent',
                    onPick: () => onAsk(post.id)
                  }
                ]),
            { key: 'report', label: 'report post', danger: true, onPick: () => onReport(post.id) }
          ]}
        />
      </span>
      <div className="min-w-0 flow-root">
          <div className="flex min-w-0 flex-nowrap items-baseline gap-2 pr-16 max-md:pr-24">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              {author ? (
                <>
                  <span className="inline-flex min-w-0 items-center [&_a]:truncate">
                    <AuthorName author={author} post={post} />
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 align-middle">
                    {author.groups.map((group) => (
                      <Badge key={group.name} group={group} card size="sm" />
                    ))}
                    {you && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue">you</span>}
                  </span>
                </>
              ) : (
                <>
                  <AuthorMark post={post} />
                  <span className="min-w-0 truncate font-semibold text-decrease">anonymous</span>
                </>
              )}
              {replies > 0 && <span className="shrink-0 font-code text-xs text-textTertiary">{`>>${replies} replies`}</span>}
            </div>
            <PostMeta post={post} onQuote={onQuote} />
          </div>
          {reply && (
            <div className="mt-2 max-w-[65ch]">
              <ReplyQuote
                shape="bubbles"
                quote={{ from: labelOf(reply), text: reply.text, avatar: reply.author?.avatar ?? null, images: reply.images, audio: reply.audio }}
                onJump={() => onJump(reply.id)}
              />
            </div>
          )}
          {post.images.length > 0 && (
            <div className="mb-2">
              <ThreadImages post={post} at={start} total={total} />
            </div>
          )}
          {post.text && (
            <div className="mt-1 flex max-w-[65ch] flex-col gap-[0.5lh] text-sm leading-relaxed text-textPrimary">
              <PostText text={post.text} known={known} onJump={onJump} />
            </div>
          )}
          {post.file && <BoardFile file={post.file} />}
          {post.audio && (
            <div className="mt-3">
              <AudioPlayer src={post.audio.src} durationMs={post.audio.durationMs} peaks={post.audio.peaks} label="voice message" />
            </div>
          )}
      </div>
    </article>
  )
}

export function ThreadPage({
  embedded = false,
  listOpen: listOpenProp,
  onList
}: {
  embedded?: boolean
  listOpen?: boolean
  onList?: (open: boolean) => void
}) {
  const { board = '', slug = '' } = useParams()
  const [quoteAt, setQuoteAt] = useState<{ id: number; n: number } | null>(null)
  const shape = useAtomValue(chatStyleAtom)
  const me = useAtomValue(meAtom)
  const { filters } = useFilters()
  const query = useBoardQuery(board)
  const { board: spec } = useBoard(board)
  const { thread: found, missing, older, loadOlder } = useThreadPosts(board, slug)
  useThreadEvents(board, slug)
  const cards = useThreads(board)
  const mine = useMine(board, slug)
  const asked = askedPosts(useAsks().data, board, slug)
  const human = useHumanTokens('reply-turnstile')
  const [listOwn, setListOwn] = useState(false)
  const listOpen = listOpenProp ?? listOwn
  const setListOpen = onList ?? setListOwn
  const [at, setAt] = useState<number | null>(null)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [report, setReport] = useState<number | null>(null)
  const [askFailed, setAskFailed] = useState<string | null>(null)
  const follow = useRef(false)
  const meName = typeof me === 'string' ? me : null
  const tail = found?.posts[found.posts.length - 1]?.id
  const head = found?.posts[0]?.id
  const pane = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const posts = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const before = useRef<number | null>(null)
  const [pinned, setPinned] = useState(true)
  const dockKey = found ? `${board}:${slug}:${found.posts.length}` : ''

  useLayoutEffect(() => {
    const paneEl = pane.current
    const postsEl = posts.current
    const dockEl = dock.current
    if (!paneEl || !postsEl || !dockEl) return
    const measure = () => {
      const next = postsEl.scrollHeight + dockEl.offsetHeight > paneEl.clientHeight + 1
      setPinned((cur) => (cur === next ? cur : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(paneEl)
    ro.observe(postsEl)
    ro.observe(dockEl)
    return () => ro.disconnect()
  }, [dockKey])

  useEffect(() => {
    const id = window.location.hash.replace('#', '')
    if (!id || !found) return
    document.getElementById(id)?.scrollIntoView({ block: 'center' })
  }, [board, slug, !!found])

  useLayoutEffect(() => {
    if (!follow.current || tail === undefined) return
    follow.current = false
    document.getElementById(`p${tail}`)?.scrollIntoView({ block: 'nearest' })
  }, [tail])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || before.current === null) return
    el.scrollTop += el.scrollHeight - before.current
    before.current = null
  }, [head])

  const [openThread, setOpenThread] = useState(`${board}/${slug}`)
  if (openThread !== `${board}/${slug}`) {
    setOpenThread(`${board}/${slug}`)
    setReply(null)
    setReport(null)
    setQuoteAt(null)
  }

  if (missing) return <Navigate to={`/board/${board}`} replace />
  if (!found) return null
  const thread = found
  const byId = new Map(thread.posts.map((post) => [post.id, post]))
  const shots = thread.posts.flatMap((post) =>
    post.images.map((image) => ({
      image,
      sender: { from: labelOf(post), avatar: post.author?.avatar ?? null, at: post.at } satisfies Sender
    }))
  )
  const active = cards.filter(
    (card) => (card.slug === slug || allows(filters, `${card.subject} ${card.excerpt}`)) && threadMatches(query, card, slug)
  )
  const closed = thread.closed || thread.archived

  const closeShot = () => setAt(null)
  const openMedia = (key: string) => {
    const index = shots.findIndex((shot) => pictureKey(shot.image.id) === key)
    if (index < 0) return false
    setAt(index)
    return true
  }
  const jump = (id: number) => {
    document.getElementById(`p${id}`)?.scrollIntoView({ block: 'center' })
  }
  const sendAsk = async (id: number) => {
    try {
      await ask(board, slug, id, await human.take())
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) setAskFailed(messageOf(err))
    }
    void queryClient.invalidateQueries({ queryKey: boardKeys.asks })
  }
  const starts = thread.posts.map((_, index) => thread.posts.slice(0, index).reduce((sum, item) => sum + item.images.length, 0))

  const frame = (
      <OpenMediaContext.Provider value={openMedia}>
        <div className={cn('flex h-full min-h-0 items-stretch', embedded ? 'min-w-0 flex-1 flex-col' : 'gap-6 max-md:h-[calc(100dvh-var(--page-top,5.5rem))]')}>
          {!embedded && spec && <ThreadSidebar board={spec} active={active} currentSlug={slug} />}
          <BoardDropZone ref={pane} id="thread-drop" off={closed} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              id="thread"
              ref={scroller}
              data-style={shape}
              onScroll={(e) => {
                const el = e.currentTarget
                if (!older || el.scrollTop > OLDER_PX || before.current !== null) return
                before.current = el.scrollHeight
                void loadOlder()
              }}
              className={cn('min-h-0 px-1 text-sm', pinned ? 'flex-1 overflow-y-auto overscroll-contain' : 'overflow-visible')}
            >
              <div ref={posts}>
              {thread.posts.map((post, index) => (
                <PostLine
                  key={post.id}
                  post={post}
                  me={meName}
                  mine={mine.has(post.id)}
                  asked={asked.has(post.id)}
                  start={starts[index] ?? 0}
                  total={shots.length}
                  onReply={(item) =>
                    setReply({
                      id: item.id,
                      name: labelOf(item),
                      text: item.text,
                      images: item.images.length,
                      video: item.file?.kind === 'video',
                      audio: !!item.audio
                    })
                  }
                  onAsk={(id) => void sendAsk(id)}
                  onReport={setReport}
                  onJump={jump}
                  onQuote={(id) => setQuoteAt({ id, n: Date.now() })}
                  known={byId}
                  replies={backlinkCount(thread.posts, post.id)}
                  op={post.op}
                />
              ))}
              </div>
            </div>
            <div
              ref={dock}
              data-dock={!closed || undefined}
              className={cn('shrink-0 border-t border-primaryStroke px-2 py-1.5', !closed && ['bubble:border-transparent', COMPOSER_BOTTOM])}
            >
              {human.widget}
              {closed ? (
                <p className="text-xs text-textTertiary">comments closed</p>
              ) : (
                <ReplyComposer
                  key={`${board}:${slug}`}
                  board={board}
                  slug={slug}
                  reply={reply}
                  quoteAt={quoteAt}
                  take={human.take}
                  onClearReply={() => setReply(null)}
                  onSent={() => {
                    follow.current = true
                    setReply(null)
                  }}
                />
              )}
            </div>
          </BoardDropZone>
        </div>
        {listOpen && spec && <ThreadListSheet board={spec} active={active} currentSlug={slug} onClose={() => setListOpen(false)} />}
        {at !== null && (
          <MediaView
            items={shots.map((shot) => ({ kind: 'picture' as const, id: shot.image.id, sender: shot.sender }))}
            at={at}
            shown={shots.map((shot) => shot.image.id)}
            onStep={shots.length > 1 ? (by) => setAt((cur) => (cur === null ? cur : (cur + by + shots.length) % shots.length)) : undefined}
            onClose={closeShot}
          />
        )}
        {report !== null && (
          <ConfirmDialog
            id="report-post"
            title="report post"
            closable
            heroIcon={RiFlagLine}
            heroDanger
            yes="report"
            no="cancel"
            onYes={() => setReport(null)}
            onNo={() => setReport(null)}
          />
        )}
        {askFailed && <ConfirmDialog id="ask-failed" title={askFailed} closable alone yes="ok" onYes={() => setAskFailed(null)} onNo={() => setAskFailed(null)} />}
      </OpenMediaContext.Provider>
  )
  if (embedded) return frame
  return (
    <PageFrame
      wide
      shell
      fit
      boardHead
      titleId="thread-title"
      title={
        spec ? (
          <BoardTitle
            board={spec}
            subject={
              <>
                <span className="hidden min-w-0 truncate text-lg font-semibold leading-none lg:block">{thread.subject}</span>
                <button
                  type="button"
                  id="thread-list-open"
                  aria-haspopup="dialog"
                  aria-expanded={listOpen}
                  className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-control border border-transparent text-left text-lg font-semibold leading-none outline-none focus-visible:border-primaryBlue max-md:min-h-11 lg:hidden"
                  onClick={() => setListOpen(true)}
                >
                  <span className="min-w-0 truncate">{thread.subject}</span>
                  <RiArrowDownSLine aria-hidden size={16} className="shrink-0" />
                </button>
              </>
            }
          />
        ) : (
          thread.subject
        )
      }
    >
      {frame}
    </PageFrame>
  )
}
