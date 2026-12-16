import { RiArrowDownSLine, RiFlagLine, RiUserLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { type FocusEvent, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'

import { ReplyComposer, type ReplyTarget } from '@/app/board/compose'
import { kept, useFilters } from '@/app/board/prefs'
import { BoardTitle, useBoardBanner } from '@/app/board/catalog'
import { BoardFiles } from '@/app/board/FileCard'
import { backlinkCount, PostText } from '@/app/board/quotes'
import { seedReady, subscribeSeed } from '@/app/board/seed-images'
import { useBoardVersion } from '@/app/board/store'
import { ThreadListSheet, ThreadSidebar } from '@/app/board/ThreadSidebar'
import { getThread } from '@/contracts/get-thread'
import { BOARDS } from '@/contracts/model'
import { getThreads } from '@/contracts/get-threads'
import type { Post, PostAccount } from '@/contracts/model'
import { faceHash } from '@/infra/generated-face'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { chatStyleAtom, type ChatStyle } from '@/infra/atoms/settings-atoms'
import { FACE_SIZE } from '@/infra/chat-face'
import { COMPOSER_BOTTOM } from '@/infra/mobile'
import { pictureSrc } from '@/infra/chat-video'
import { pictureKey, type Sender } from '@/infra/media-gallery'
import { boxStyle } from '@/infra/picture-size'
import { BG } from '@/shared-components/avatar-data'
import { Badge } from '@/shared-components/Badge'
import { BuryMark } from '@/shared-components/bury-wall'
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer'
import { clock, LineActions, ReplyQuote, stamp } from '@/shared-components/ChatLine'
import { ACTIONS_HIDDEN, ACTIONS_SHOWN, useLongPress } from '@/shared-components/ChatLineParts'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { Face } from '@/shared-components/Face'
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
const THUMB_MAX = [448, 120] as const

function ThreadImages({
  ids,
  sizes,
  at,
  total,
  wide
}: {
  ids: string[]
  sizes: Record<string, readonly [number, number]>
  at: number
  total: number
  wide?: boolean
}) {
  const open = useOpenMedia()
  if (ids.length === 0) return null
  return (
    <span className="mt-1 flex max-w-full flex-wrap gap-1">
      {ids.map((id, i) => (
        <button
          key={`${id}-${i}`}
          type="button"
          aria-label={`open image ${at + i + 1} of ${total}`}
          className="block w-full max-w-full cursor-pointer overflow-hidden rounded-card border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none"
          style={wide ? { aspectRatio: sizes[id] ? `${sizes[id][0]} / ${sizes[id][1]}` : '4 / 3' } : boxStyle({ size: sizes[id], max: THUMB_MAX })}
          onClick={() => open?.(pictureKey(id))}
        >
          <MediaBox src={pictureSrc(id)} className="h-full w-full" />
        </button>
      ))}
    </span>
  )
}

function BuryFace({ seed, className }: { seed: string; className?: string }) {
  const color = BG[faceHash(seed) % BG.length] ?? BG[0]!
  return (
    <span className={cn('flex shrink-0 overflow-hidden rounded-avatar border border-primaryStroke', className)}>
      <BuryMark color={color} seed={seed} className="block h-full w-full" />
    </span>
  )
}

function labelOf(post: Post): string {
  return post.account?.name ?? 'anonymous'
}

type MetaPlace = 'a' | 'b' | 'c'

function metaPlace(raw: string | null): MetaPlace | null {
  if (!import.meta.env.DEV) return null
  return raw === 'a' || raw === 'b' || raw === 'c' ? raw : null
}

function PostMark({ post }: { post: Post }) {
  if (post.account) return <Face name={post.account.name} version={post.account.avatar} className="mr-0 h-5 w-5 shrink-0 rounded-sm" />
  return (
    <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-decrease">
      <RiUserLine size={14} />
    </span>
  )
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

function PostMeta({ post, place, onQuote }: { post: Post; place: MetaPlace; onQuote: (id: number) => void }) {
  const num = <PostNo id={post.id} onQuote={onQuote} />
  const time = <PostWhen at={post.at} />
  return (
    <span className={cn('inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap', place === 'c' && 'w-[22ch]')}>
      {place === 'a' ? (
        <>
          {num}
          {time}
        </>
      ) : (
        <>
          {time}
          {num}
        </>
      )}
    </span>
  )
}

function AccountFace({ account, shape, postId }: { account: PostAccount; shape: ChatStyle; postId: number }) {
  const peek = usePeek(PEEK_MS)
  const person = { name: account.name, verified: true, oauth_verified: account.oauth, avatar: account.avatar, groups: account.groups }
  const watch = {
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => peek.show(e, e.currentTarget.closest('#thread')),
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => peek.leave(e.currentTarget),
    onFocus: (e: FocusEvent<HTMLElement>) => peek.focus(e, e.currentTarget.closest('#thread')),
    onBlur: peek.blur,
    onKeyDown: peek.keyDown
  }
  return (
    <span className="inline-flex" {...watch}>
      <ProfileLink person={person} twin className="flex">
        <Face name={account.name} version={account.avatar} className={FACE_SIZE[shape]} />
      </ProfileLink>
      {peek.at && <PersonCard id={`post-peek-${postId}`} person={person} at={peek.at} hold={peek.hold} follow />}
    </span>
  )
}

function AccountName({ account, postId }: { account: PostAccount; postId: number }) {
  const peek = usePeek(PEEK_MS)
  const person = { name: account.name, verified: true, oauth_verified: account.oauth, avatar: account.avatar, groups: account.groups }
  return (
    <>
      <span
        className="inline-flex min-w-0"
        onPointerEnter={(e) => peek.show(e, e.currentTarget.closest('#thread'))}
        onPointerLeave={(e) => peek.leave(e.currentTarget)}
        onFocus={(e) => peek.focus(e, e.currentTarget.closest('#thread'))}
        onBlur={peek.blur}
        onKeyDown={peek.keyDown}
      >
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
  op,
  meta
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
  meta: MetaPlace | null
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
        op ? 'py-4' : 'py-2',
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
        <LineActions onReply={() => onReply(post)} text={post.text} menu={[{ key: 'report', label: 'report post', onPick: () => onReport(post.id) }]} />
      </span>
      <div className={cn('flex', op && 'gap-3')}>
        {op && (account ? <AccountFace account={account} shape="blocks" postId={post.id} /> : <BuryFace seed={post.anon ?? 'anonymous'} className={FACE_SIZE.blocks} />)}
        <div className="min-w-0 flex-1 flow-root">
          {meta ? (
            <div className="flex min-w-0 flex-nowrap items-baseline gap-2 pr-16 max-md:pr-24">
              {meta === 'c' && <PostMeta post={post} place={meta} onQuote={onQuote} />}
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <PostMark post={post} />
                {account ? (
                  <>
                    <span className="inline-flex min-w-0 items-center [&_a]:truncate">
                      <AccountName account={account} postId={post.id} />
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 align-middle">
                      {account.groups.map((group) => (
                        <Badge key={group.name} group={group} card size="sm" />
                      ))}
                      {mine && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue">you</span>}
                    </span>
                  </>
                ) : (
                  <span className="min-w-0 truncate font-semibold text-decrease">anonymous</span>
                )}
                {replies > 0 && <span className="shrink-0 font-code text-xs text-textTertiary">{`>>${replies} replies`}</span>}
              </div>
              {meta !== 'c' && <PostMeta post={post} place={meta} onQuote={onQuote} />}
            </div>
          ) : op ? (
            <div className="flex min-w-0 items-baseline gap-2 pr-16 max-md:pr-24">
              {account ? (
                <>
                  <AccountName account={account} postId={post.id} />
                  <span className="inline-flex items-center gap-1 align-middle">
                    {account.groups.map((group) => (
                      <Badge key={group.name} group={group} card size="sm" />
                    ))}
                    {mine && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue">you</span>}
                  </span>
                </>
              ) : (
                <span className="font-semibold text-decrease">anonymous</span>
              )}
              <PostWhen at={post.at} />
              <PostNo id={post.id} onQuote={onQuote} />
              {replies > 0 && <span className="shrink-0 font-code text-xs text-textTertiary">{`>>${replies} replies`}</span>}
            </div>
          ) : (
            <p className="pr-16 font-code text-xs text-textTertiary max-md:pr-24">
              <span className={account ? 'text-textPrimary' : 'text-decrease'}>{labelOf(post)}</span> <PostWhen at={post.at} />{' '}
              <PostNo id={post.id} onQuote={onQuote} />
              {replies > 0 && ` >>${replies} replies`}
            </p>
          )}
          {quote && (
            <div className="mt-2 max-w-[65ch]">
              <ReplyQuote shape="bubbles" quote={quote} onJump={() => quoted && onJump(quoted.id)} />
            </div>
          )}
          {post.images.length > 0 && (
            <div className={cn('mb-2', op ? 'float-left mr-3 w-[240px] max-md:float-none max-md:mr-0 max-md:w-full' : 'float-left mr-2 w-28')}>
              <ThreadImages
                ids={post.images.map((image) => image.src)}
                sizes={Object.fromEntries(post.images.map((image) => [image.src, [image.w, image.h] as const]))}
                at={start}
                total={total}
                wide={op}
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
      </div>
    </article>
  )
}

export function ThreadPage() {
  const { board = '', slug = '' } = useParams()
  const [search] = useSearchParams()
  const meta = metaPlace(search.get('meta'))
  const [quoteAt, setQuoteAt] = useState<{ id: number; n: number } | null>(null)
  useBoardVersion()
  const seeded = useSyncExternalStore(subscribeSeed, seedReady, () => true)
  const shape = useAtomValue(chatStyleAtom)
  const me = useAtomValue(meAtom)
  const { filters } = useFilters()
  const found = getThread(board, slug).thread
  const lists = getThreads(board)
  const [listOpen, setListOpen] = useState(false)
  const [at, setAt] = useState<number | null>(null)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [report, setReport] = useState<number | null>(null)
  const follow = useRef(false)
  const meName = typeof me === 'string' ? me : null
  const tail = found?.posts[found.posts.length - 1]?.id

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

  return (
    <PageFrame
      wide
      shell
      noGoLive
      fit
      boardHead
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
      <OpenMediaContext.Provider value={openMedia}>
        <div className="flex h-full min-h-0 items-stretch gap-6 max-md:h-[calc(100dvh-var(--page-top,5.5rem))]">
          <ThreadSidebar
            board={board}
            active={active}
            currentSlug={slug}
            color={`rgb(${(BOARDS.find((item) => item.slug === board)?.accent ?? [79, 139, 255]).join(' ')})`}
          />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div id="thread" data-style={shape} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 text-sm">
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
                    meta={meta}
                  />
                )
              })}
            </div>
            {closed ? (
              <p className="shrink-0 py-4 text-xs text-textTertiary">comments closed</p>
            ) : (
              <div data-dock className={cn('shrink-0 border-t border-primaryStroke p-2 bubble:border-transparent', COMPOSER_BOTTOM)}>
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
          </div>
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
    </PageFrame>
  )
}
