import { RiArrowDownSLine, RiFlagLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Navigate, useParams } from 'react-router-dom'

import { BoardDropZone, ReplyComposer, type ReplyTarget } from '@/app/board/compose'
import { kept, useFilters } from '@/app/board/prefs'
import { BoardTitle, boardMotion, useBoardBanner } from '@/app/board/catalog'
import { BoardFiles } from '@/app/board/FileCard'
import { AuthorMark, backlinkCount, PostText } from '@/app/board/quotes'
import { seedReady, subscribeSeed } from '@/app/board/seed-images'
import { useBoardVersion } from '@/app/board/store'
import { ThreadListSheet, ThreadSidebar } from '@/app/board/ThreadSidebar'
import { getThread } from '@/contracts/get-thread'
import { BOARDS } from '@/contracts/model'
import { getThreads } from '@/contracts/get-threads'
import { friendRequestPending, friendRequestVersion, sendFriendRequest, subscribeFriendRequests } from '@/contracts/send-friend-request'
import type { Post, PostAccount } from '@/contracts/model'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { chatStyleAtom } from '@/infra/atoms/settings-atoms'
import { COMPOSER_BOTTOM } from '@/infra/mobile'
import { pictureSrc } from '@/infra/chat-video'
import { pictureKey, type Sender } from '@/infra/media-gallery'
import { boxStyle } from '@/infra/picture-size'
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

function ThreadImages({
  ids,
  sizes,
  at,
  total
}: {
  ids: string[]
  sizes: Record<string, readonly [number, number]>
  at: number
  total: number
}) {
  const open = useOpenMedia()
  if (ids.length === 0) return null
  return (
    <span className="mt-1 flex max-w-full flex-wrap items-start gap-1">
      {ids.map((id, i) => (
        <button
          key={`${id}-${i}`}
          type="button"
          aria-label={`open image ${at + i + 1} of ${total}`}
          className="block max-w-full bg-backgroundTertiary cursor-pointer overflow-hidden rounded-card border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none"
          style={boxStyle({ size: sizes[id], max: THUMB_MAX })}
          onClick={() => open?.(pictureKey(id))}
        >
          <MediaBox src={pictureSrc(id)} fit="contain" className="h-full w-full" />
        </button>
      ))}
    </span>
  )
}

function labelOf(post: Post): string {
  return post.account?.name ?? 'anonymous'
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

function AccountName({ account, postId, post }: { account: PostAccount; postId: number; post: Post }) {
  const peek = usePeek(PEEK_MS)
  const person = { name: account.name, verified: true, oauth_verified: account.oauth, avatar: account.avatar, groups: account.groups }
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
          {account.name}
        </ProfileLink>
      </span>
      {account.oauth && <OAuthMark size={14} className="ml-1 align-[-2px]" />}
      {peek.at && <PersonCard id={`post-name-${postId}`} person={person} at={peek.at} hold={peek.hold} follow />}
    </>
  )
}

function PostLine({
  post,
  me,
  quoted,
  start,
  total,
  onReply,
  onReport,
  onJump,
  onQuote,
  known,
  replies,
  op
}: {
  post: Post
  me: string | null
  quoted: Post | null
  start: number
  total: number
  onReply: (post: Post) => void
  onReport: (id: number) => void
  onJump: (id: number) => void
  onQuote: (id: number) => void
  known: ReadonlyMap<number, Post>
  replies: number
  op: boolean
}) {
  const press = useLongPress<HTMLElement>()
  const account = post.account
  const mine = !!account && account.name === me
  const quote = quoted
    ? {
        from: labelOf(quoted),
        text: quoted.text,
        avatar: quoted.account?.avatar ?? null,
        images: quoted.images.length,
        video: false,
        audio: !!quoted.voice
      }
    : null
  return (
    <article
      id={`p${post.id}`}
      data-post={post.id}
      ref={press.ref}
      {...press.handlers}
      className={cn(
        'group/line relative scroll-mt-[var(--page-top)] border-b border-primaryStroke last:border-b-0 transition-colors duration-100 [-webkit-touch-callout:none] [@media(hover:none)]:select-none',
        op ? 'py-2' : 'py-1.5',
        press.open && 'bg-primaryStroke/15'
      )}
    >
      <span
        data-line-actions
        className={cn(
          'absolute right-2 -top-3.5 z-10 flex items-center overflow-hidden rounded-control border border-primaryStroke bg-backgroundSecondary group-first/line:top-0',
          press.open ? ACTIONS_SHOWN : ACTIONS_HIDDEN
        )}
      >
        <LineActions
          onReply={() => onReply(post)}
          text={post.text}
          menu={[
            ...(post.isMine
              ? []
              : [
                  {
                    key: 'friend',
                    label: friendRequestPending(post.id) ? 'request sent' : 'add friend',
                    disabled: friendRequestPending(post.id),
                    flash: friendRequestPending(post.id) ? undefined : 'request sent',
                    onPick: () => {
                      sendFriendRequest({ postId: post.id })
                    }
                  }
                ]),
            { key: 'report', label: 'report post', danger: true, onPick: () => onReport(post.id) }
          ]}
        />
      </span>
      <div className="min-w-0 flow-root">
          <div className="flex min-w-0 flex-nowrap items-baseline gap-2 pr-16 max-md:pr-24">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              {account ? (
                <>
                  <span className="inline-flex min-w-0 items-center [&_a]:truncate">
                    <AccountName account={account} postId={post.id} post={post} />
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 align-middle">
                    {account.groups.map((group) => (
                      <Badge key={group.name} group={group} card size="sm" />
                    ))}
                    {mine && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue">you</span>}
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
          {quote && (
            <div className="mt-2 max-w-[65ch]">
              <ReplyQuote shape="bubbles" quote={quote} onJump={() => quoted && onJump(quoted.id)} />
            </div>
          )}
          {post.images.length > 0 && (
            <div className="mb-2">
              <ThreadImages
                ids={post.images.map((image) => image.src)}
                sizes={Object.fromEntries(post.images.map((image) => [image.src, [image.w, image.h] as const]))}
                at={start}
                total={total}
              />
            </div>
          )}
          {post.text && (
            <div className="mt-1 flex max-w-[65ch] flex-col gap-[0.5lh] text-sm leading-relaxed text-textPrimary">
              <PostText text={post.text} known={known} onJump={onJump} />
            </div>
          )}
          {post.files && post.files.length > 0 && <BoardFiles files={post.files} />}
          {post.voice && (
            <div className="mt-3">
              <AudioPlayer src={post.voice.src} durationMs={post.voice.durationMs} peaks={post.voice.peaks} label="voice message" />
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
  useBoardVersion()
  const seeded = useSyncExternalStore(subscribeSeed, seedReady, () => true)
  const shape = useAtomValue(chatStyleAtom)
  const me = useAtomValue(meAtom)
  const { filters } = useFilters()
  const found = getThread(board, slug).thread
  const lists = getThreads(board)
  const [listOwn, setListOwn] = useState(false)
  const listOpen = listOpenProp ?? listOwn
  const setListOpen = onList ?? setListOwn
  const [at, setAt] = useState<number | null>(null)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [report, setReport] = useState<number | null>(null)
  const follow = useRef(false)
  const meName = typeof me === 'string' ? me : null
  const tail = found?.posts[found.posts.length - 1]?.id
  const pane = useRef<HTMLDivElement>(null)
  const posts = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  useSyncExternalStore(subscribeFriendRequests, friendRequestVersion, () => 0)
  const dockKey = seeded && found ? `${board}:${slug}:${found.posts.length}` : ''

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
    if (!id) return
    document.getElementById(id)?.scrollIntoView({ block: 'center' })
  }, [board, slug])

  useLayoutEffect(() => {
    if (!follow.current || tail === undefined) return
    follow.current = false
    document.getElementById(`p${tail}`)?.scrollIntoView({ block: 'nearest' })
  }, [tail])

  useEffect(() => {
    setReply(null)
    setReport(null)
    setQuoteAt(null)
  }, [board, slug])

  const spec = BOARDS.find((item) => item.slug === board) ?? null
  const banner = useBoardBanner(board, false)
  if (!seeded) return null
  if (!found) return <Navigate to={`/board/${board}`} replace />
  const thread = found
  const byId = new Map(thread.posts.map((post) => [post.id, post]))
  const shots = thread.posts.flatMap((post) =>
    post.images.map((image) => ({
      image,
      sender: { from: labelOf(post), avatar: post.account?.avatar ?? null, at: post.at } satisfies Sender
    }))
  )
  const active = lists.active.filter((card) => card.slug === slug || kept(filters, board, `${card.subject} ${card.excerpt}`))
  const closed = thread.closed || thread.archived

  const closeShot = () => setAt(null)
  const openMedia = (key: string) => {
    const index = shots.findIndex((shot) => pictureKey(shot.image.src) === key)
    if (index < 0) return false
    setAt(index)
    return true
  }
  const jump = (id: number) => {
    document.getElementById(`p${id}`)?.scrollIntoView({ block: 'center' })
  }
  const starts = thread.posts.map((_, index) => thread.posts.slice(0, index).reduce((sum, item) => sum + item.images.length, 0))

  const frame = (
      <OpenMediaContext.Provider value={openMedia}>
        <div className={cn('flex h-full min-h-0 items-stretch', embedded ? 'min-w-0 flex-1 flex-col' : 'gap-6 max-md:h-[calc(100dvh-var(--page-top,5.5rem))]')}>
          {!embedded && (
          <ThreadSidebar
            board={board}
            active={active}
            currentSlug={slug}
            accent={spec?.accent}
            color={`rgb(${(BOARDS.find((item) => item.slug === board)?.accent ?? [79, 139, 255]).join(' ')})`}
          />
          )}
          <BoardDropZone ref={pane} id="thread-drop" off={closed} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              id="thread"
              data-style={shape}
              className={cn('min-h-0 px-1 text-sm', pinned ? 'flex-1 overflow-y-auto overscroll-contain' : 'overflow-visible')}
            >
              <div ref={posts}>
              {thread.posts.map((post, index) => {
                const quoted = post.replyTo ? (byId.get(post.replyTo) ?? null) : null
                return (
                  <PostLine
                    key={post.id}
                    post={post}
                    me={meName}
                    quoted={quoted}
                    start={starts[index] ?? 0}
                    total={shots.length}
                    onReply={(item) =>
                      setReply({
                        id: item.id,
                        name: labelOf(item),
                        text: item.text,
                        images: item.images.length,
                        video: false,
                        audio: !!item.voice
                      })
                    }
                    onReport={setReport}
                    onJump={jump}
                    onQuote={(id) => setQuoteAt({ id, n: Date.now() })}
                    known={byId}
                    replies={backlinkCount(thread.posts, post.id)}
                    op={index === 0}
                  />
                )
              })}
              </div>
            </div>
            {closed ? (
              <p ref={dock} className="shrink-0 border-t border-primaryStroke px-2 py-1.5 text-xs text-textTertiary">
                comments closed
              </p>
            ) : (
              <div ref={dock} data-dock className={cn('shrink-0 border-t border-primaryStroke px-2 py-1.5 bubble:border-transparent', COMPOSER_BOTTOM)}>
                <ReplyComposer
                  key={`${board}:${slug}`}
                  board={board}
                  slug={slug}
                  reply={reply}
                  quoteAt={quoteAt}
                  onClearReply={() => setReply(null)}
                  onSent={() => {
                    follow.current = true
                    setReply(null)
                  }}
                />
              </div>
            )}
          </BoardDropZone>
        </div>
        {listOpen && <ThreadListSheet board={board} active={active} currentSlug={slug} onClose={() => setListOpen(false)} />}
        {at !== null && (
          <MediaView
            items={shots.map((shot) => ({ kind: 'picture' as const, id: shot.image.src, sender: shot.sender }))}
            at={at}
            shown={shots.map((shot) => shot.image.src)}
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
      </OpenMediaContext.Provider>
  )
  if (embedded) return frame
  return (
    <PageFrame
      wide
      shell
      noGoLive
      fit
      boardHead
      backTo={`/board/${board}`}
      viewTransition={boardMotion()}
      titleId="thread-title"
      title={
        spec ? (
          <BoardTitle
            board={spec}
            banner={banner}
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
