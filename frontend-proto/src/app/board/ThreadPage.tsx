import { RiArrowLeftSLine, RiListUnordered } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { type CSSProperties, type FocusEvent, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { ReplyComposer } from '@/app/board/compose'
import { kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { ThreadListSheet, ThreadSidebar } from '@/app/board/ThreadSidebar'
import { getThread } from '@/contracts/get-thread'
import { getThreads } from '@/contracts/get-threads'
import type { Post, PostAccount, PostImage } from '@/contracts/model'
import { faceHash } from '@/infra/generated-face'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { FACE_SIZE } from '@/infra/chat-face'
import type { Sender } from '@/infra/media-gallery'
import { dropSealed, holdSealed } from '@/infra/sealed-urls'
import { BG } from '@/shared-components/avatar-data'
import { Badge } from '@/shared-components/Badge'
import { BuryMark } from '@/shared-components/bury-wall'
import { Button, buttonClassName } from '@/shared-components/Button'
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer'
import { clock, LineActions, ReplyQuote, stamp } from '@/shared-components/ChatLine'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { Face } from '@/shared-components/Face'
import { LinkedText } from '@/shared-components/LinkedText'
import { MediaView } from '@/shared-components/MediaView'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { PageFrame } from '@/shared-components/PageFrame'
import { PersonCard } from '@/shared-components/PersonCard'
import { usePeek } from '@/shared-components/peek'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const AVATAR = FACE_SIZE.blocks

const PEEK_MS = 200

function frame(image: PostImage, maxW: number, maxH: number): CSSProperties {
  const w = Math.max(1, image.w)
  const h = Math.max(1, image.h)
  const width = Math.min(maxW, Math.round(maxH * (w / h)))
  return { width, maxWidth: '100%', aspectRatio: `${w} / ${h}` }
}

function BuryFace({ seed, className }: { seed: string; className?: string }) {
  const color = BG[faceHash(seed) % BG.length] ?? '#7a8cff'
  return (
    <span className={cn('flex shrink-0 overflow-hidden rounded-avatar border border-primaryStroke', className)}>
      <BuryMark color={color} seed={seed} className="block h-full w-full" />
    </span>
  )
}

function labelOf(post: Post): string {
  return post.account?.name ?? 'anonymous'
}

function Shot({ image, op, onOpen }: { image: PostImage; op: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label="open image"
      onClick={onOpen}
      style={frame(image, op ? 320 : 160, op ? 220 : 120)}
      className="relative block max-w-full overflow-hidden rounded-card border border-primaryStroke bg-background focus-visible:border-primaryBlue focus-visible:outline-none"
    >
      <img src={image.src} alt="" width={image.w} height={image.h} className="block h-full w-full object-cover" />
    </button>
  )
}

function AccountFace({ account, postId }: { account: PostAccount; postId: number }) {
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
        <Face name={account.name} version={account.avatar} className={AVATAR} />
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
  op,
  me,
  quoted,
  onOpen,
  onReply,
  onReport,
  onJump
}: {
  post: Post
  op: boolean
  me: string | null
  quoted: Post | null
  onOpen: (offset: number) => void
  onReply: (post: Post) => void
  onReport: (id: number) => void
  onJump: (id: number) => void
}) {
  const account = post.account
  const mine = !!account && account.name === me
  const quote = quoted
    ? {
        from: labelOf(quoted),
        text: quoted.text,
        avatar: quoted.account?.avatar ?? null,
        images: quoted.images.length,
        audio: !!quoted.voice
      }
    : null
  return (
    <article id={`p${post.id}`} data-post={post.id} className="group/line relative scroll-mt-24 border-b border-primaryStroke py-5">
      <div className="pointer-events-none absolute right-0 top-3 opacity-0 transition-opacity duration-150 focus-within:pointer-events-auto focus-within:opacity-100 group-hover/line:pointer-events-auto group-hover/line:opacity-100">
        <span className="pointer-events-auto flex items-center overflow-hidden rounded-control border border-primaryStroke bg-backgroundSecondary">
          <LineActions onReply={() => onReply(post)} text={post.text} menu={[{ key: 'report', label: 'report post', onPick: () => onReport(post.id) }]} />
        </span>
      </div>
      <div className="flex gap-3">
        {account ? <AccountFace account={account} postId={post.id} /> : <BuryFace seed={post.anon ?? 'anonymous'} className={AVATAR} />}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2 pr-16">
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
            <Tooltip content={stamp(post.at)}>
              <time dateTime={new Date(post.at).toISOString()} className="shrink-0 text-xs tabular-nums text-textTertiary">
                {clock(post.at)}
              </time>
            </Tooltip>
          </div>
          {quote && (
            <div className="mt-2 max-w-[65ch]">
              <ReplyQuote shape="blocks" quote={quote} onJump={() => quoted && onJump(quoted.id)} />
            </div>
          )}
          {post.text && (
            <div className="mt-3 max-w-[65ch] whitespace-pre-wrap text-[15px] leading-7 text-textPrimary">
              <LinkedText text={post.text} />
            </div>
          )}
          {post.images.length > 0 && (
            <span className="mt-3 flex max-w-full flex-wrap gap-2">
              {post.images.map((image, i) => (
                <Shot key={`${post.id}-${i}`} image={image} op={op && i === 0} onOpen={() => onOpen(i)} />
              ))}
            </span>
          )}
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
  useBoardVersion()
  const me = useAtomValue(meAtom)
  const { filters } = useFilters()
  const found = getThread(board, slug).thread
  const lists = getThreads(board)
  const [listOpen, setListOpen] = useState(false)
  const [at, setAt] = useState<number | null>(null)
  const [reply, setReply] = useState<{ id: number; name: string } | null>(null)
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
  const archived = lists.archived.filter((card) => card.slug === slug || kept(filters, board, card.subject))
  const closed = thread.closed || thread.archived

  const openShot = (index: number) => {
    void Promise.all(shots.map((shot) => holdSealed(shot.image.src, async () => ({ state: 'ok' as const, url: shot.image.src, sensitive: false })))).then(() =>
      setAt(index)
    )
  }
  const closeShot = () => {
    for (const shot of shots) dropSealed(shot.image.src)
    setAt(null)
  }
  const jump = (id: number) => {
    document.getElementById(`p${id}`)?.scrollIntoView({ block: 'center' })
  }

  let cursor = 0
  return (
    <PageFrame wide shell title={thread.subject} titleId="thread-title">
      <div className="flex items-start gap-6">
        <ThreadSidebar board={board} active={active} archived={archived} currentSlug={slug} />
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-center gap-2 lg:hidden">
            <Link to={`/board/${board}`} className={buttonClassName('secondary', 'gap-0.5 px-2.5 py-1 text-xs', 'sm')}>
              <RiArrowLeftSLine aria-hidden size={15} />/{board}/
            </Link>
            <Button id="thread-list-open" size="sm" onClick={() => setListOpen(true)} className="gap-1.5 px-2.5 py-1 text-xs">
              <RiListUnordered aria-hidden size={15} />
              threads
            </Button>
          </div>
          <div id="thread" className="w-full">
            {thread.posts.map((post, index) => {
              const start = cursor
              cursor += post.images.length
              const quoted = post.replyTo ? (byId.get(post.replyTo) ?? null) : null
              return (
                <PostLine
                  key={post.id}
                  post={post}
                  op={index === 0}
                  me={meName}
                  quoted={quoted}
                  onOpen={(offset) => openShot(start + offset)}
                  onReply={(item) => setReply({ id: item.id, name: labelOf(item) })}
                  onReport={setReport}
                  onJump={jump}
                />
              )
            })}
          </div>
          {closed ? (
            <p className="mt-4 text-center text-sm font-semibold text-textSecondary">comments closed</p>
          ) : (
            <div className="mt-3">
              <ReplyComposer
                key={`${board}:${slug}`}
                board={board}
                slug={slug}
                reply={reply}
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
      {listOpen && <ThreadListSheet board={board} active={active} archived={archived} currentSlug={slug} onClose={() => setListOpen(false)} />}
      {at !== null && (
        <MediaView
          items={shots.map((shot) => ({ kind: 'picture' as const, id: shot.image.src, sender: shot.sender }))}
          at={at}
          onStep={shots.length > 1 ? (by) => setAt((cur) => (cur === null ? cur : (cur + by + shots.length) % shots.length)) : undefined}
          onClose={closeShot}
        />
      )}
      {report !== null && (
        <ConfirmDialog id="report-post" title="report post" yes="report" no="cancel" onYes={() => setReport(null)} onNo={() => setReport(null)} />
      )}
    </PageFrame>
  )
}
